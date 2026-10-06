//! Deterministic adaptive drawing/photo vision pipeline (v3.79.21, Blocker 1).
//!
//! A single 1600 px presentation derivative is not enough for a large
//! construction drawing: dimensions, callouts and small annotation text are
//! blurred away by the downscale. This module adds the smallest reliable,
//! *deterministic* strategy — no model decides whether tiling is needed:
//!
//!   ORIGINAL SOURCE
//!     → OVERVIEW (the existing bounded presentation, whole-source context)
//!     → HIGH-RESOLUTION TILES (native-resolution crops with bounded overlap)
//!     → COMBINED RESULT (the caller analyses overview + tiles and tags regions)
//!     → TRACEABLE SOURCE REFERENCES (every tile carries its source coordinates)
//!
//! The ORIGINAL is never replaced. A derivative (overview or tile) is a view of
//! it, and each tile records `(x, y, width, height)` back into the original
//! pixel grid plus the source dimensions, so a region observation is traceable.
//!
//! Everything here is pure image work: classification, planning, cropping,
//! encoding. The caller owns provider calls, persistence and provenance.

use image::DynamicImage;

use crate::commands::knowledge::{
    decodable_image_format, encode_presentation, presentation_is_png, Presentation,
    VISUAL_PRESENTATION_FALLBACK_DIM, VISUAL_PRESENTATION_MAX_BYTES,
    VISUAL_PRESENTATION_MAX_DIM, VISUAL_SOURCE_MAX_PIXELS,
};

/// The overview keeps the current whole-source presentation contract.
pub const OVERVIEW_MAX_DIM: u32 = VISUAL_PRESENTATION_MAX_DIM;

/// Target long edge of a native-resolution tile. A source no larger than this on
/// its long edge is served as a single native tile (no downscale at all).
pub const TILE_TARGET_DIM: u32 = 1536;

/// Bounded overlap (source pixels) added on each interior edge so an annotation
/// that crosses a tile boundary is fully present in at least one tile.
pub const TILE_OVERLAP: u32 = 64;

/// Deterministic grid maximum per axis. Four columns × four rows = at most
/// [`MAX_VISUAL_TILES`] tiles for any source; larger sources use larger native
/// crops, capped at this grid rather than an unbounded tile count.
pub const TILE_MAX_GRID: u32 = 4;

/// The hard ceiling on tiles per source.
pub const MAX_VISUAL_TILES: usize = (TILE_MAX_GRID * TILE_MAX_GRID) as usize;

/// A tile that cannot be encoded under this many bytes is downscaled once; if it
/// still exceeds the bound the source is refused honestly rather than silently
/// truncated.
pub const TILE_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Below this long edge the overview preserves detail well enough that tiling
/// adds nothing — an ordinary photo or a small image is left alone.
pub const DRAWING_MIN_LONG_DIM: u32 = 2000;

/// What the deterministic classifier decided the source is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VisualKind {
    Photograph,
    Drawing,
    Document,
    /// The source is small enough that the overview is effectively lossless.
    OverviewOnly,
}

impl VisualKind {
    pub fn as_str(self) -> &'static str {
        match self {
            VisualKind::Photograph => "photograph",
            VisualKind::Drawing => "drawing",
            VisualKind::Document => "document",
            VisualKind::OverviewOnly => "overview_only",
        }
    }

    /// Does this class benefit from high-resolution tiles?
    pub fn needs_tiles(self) -> bool {
        matches!(self, VisualKind::Drawing | VisualKind::Document)
    }
}

fn div_ceil(a: u32, b: u32) -> u32 {
    if b == 0 {
        return a;
    }
    (a + b - 1) / b
}

/// Classify a source WITHOUT a model.
///
/// Signals, in order:
///   • a source whose long edge is below [`DRAWING_MIN_LONG_DIM`] gains nothing
///     from tiling → `OverviewOnly`;
///   • a file NAME carrying a page/document token → `Document`;
///   • a file NAME carrying a drawing token → `Drawing`;
///   • a LOSSLESS image (png/gif/bmp/webp/tiff) whose long edge is large →
///     `Drawing` (site photographs are almost always JPEG; plans, exports and
///     screenshots are lossless). This deliberately fails toward *more*
///     analysis: a large lossless photo tiled unnecessarily costs a little I/O,
///     while an untiled drawing loses contractual detail silently.
///   • otherwise → `Photograph`.
///
/// `name_hint` is the display file name only; it is never used as authority.
pub fn classify_visual_source(
    width: u32,
    height: u32,
    format_label: &str,
    name_hint: Option<&str>,
) -> VisualKind {
    let long = width.max(height);
    if long <= DRAWING_MIN_LONG_DIM {
        return VisualKind::OverviewOnly;
    }
    let name = name_hint.unwrap_or("").to_lowercase();
    let has = |tokens: &[&str]| tokens.iter().any(|t| name.contains(t));

    if has(&[
        "scan", "skjal", "blað", "blad", "page", "síða", "sida", "document", "fylgiskjal",
    ]) {
        return VisualKind::Document;
    }
    if has(&[
        "teikn", "plan", "drawing", "section", "detail", "sheet", "plot", "grunn", "snið",
        "snid", "útboð", "utbod", "verklýsing", "verklysing", "elevation", "floor", "site-plan",
        "siteplan", "kvöð", "hluta", "mæliblað", "maeliblad",
    ]) {
        return VisualKind::Drawing;
    }
    let lossless = matches!(format_label, "png" | "gif" | "bmp" | "webp" | "tiff");
    if lossless {
        VisualKind::Drawing
    } else {
        VisualKind::Photograph
    }
}

/// Classify from the image HEADER only — no full decode. Lets the ingest worker
/// decide whether an expensive derivative build is needed without decoding a
/// photograph it will send whole.
pub fn classify_from_bytes(
    bytes: &[u8],
    format_label: &str,
    name_hint: Option<&str>,
) -> Option<(u32, u32, VisualKind)> {
    use image::ImageReader;
    let fmt = decodable_image_format(format_label)?;
    let (w, h) = ImageReader::with_format(std::io::Cursor::new(bytes), fmt)
        .into_dimensions()
        .ok()?;
    Some((w, h, classify_visual_source(w, h, format_label, name_hint)))
}

/// One tile's rectangle in the ORIGINAL source pixel grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileRect {
    pub index: usize,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub cols: u32,
    pub rows: u32,
}

/// Plan a bounded grid of overlapping native-resolution tiles.
///
/// The grid is `ceil(long / TILE_TARGET_DIM)` per axis, clamped to
/// [`TILE_MAX_GRID`] and to the source dimensions, so the count is always
/// deterministic and at most [`MAX_VISUAL_TILES`]. Interior edges gain
/// [`TILE_OVERLAP`] (further clamped to a quarter of the cell) so boundary
/// annotations are not lost. Every source pixel is covered.
pub fn plan_tiles(width: u32, height: u32) -> Vec<TileRect> {
    if width == 0 || height == 0 {
        return Vec::new();
    }
    let cols = div_ceil(width, TILE_TARGET_DIM)
        .clamp(1, TILE_MAX_GRID)
        .min(width);
    let rows = div_ceil(height, TILE_TARGET_DIM)
        .clamp(1, TILE_MAX_GRID)
        .min(height);
    let mut tiles = Vec::with_capacity((cols * rows) as usize);
    for j in 0..rows {
        for i in 0..cols {
            let cell_x0 = (width as u64 * i as u64 / cols as u64) as u32;
            let cell_x1 = (width as u64 * (i as u64 + 1) / cols as u64) as u32;
            let cell_y0 = (height as u64 * j as u64 / rows as u64) as u32;
            let cell_y1 = (height as u64 * (j as u64 + 1) / rows as u64) as u32;
            let cell_w = cell_x1.saturating_sub(cell_x0).max(1);
            let cell_h = cell_y1.saturating_sub(cell_y0).max(1);
            let ox = TILE_OVERLAP.min(cell_w / 4);
            let oy = TILE_OVERLAP.min(cell_h / 4);
            let x0 = cell_x0.saturating_sub(if i > 0 { ox } else { 0 });
            let x1 = (cell_x1 + if i + 1 < cols { ox } else { 0 }).min(width);
            let y0 = cell_y0.saturating_sub(if j > 0 { oy } else { 0 });
            let y1 = (cell_y1 + if j + 1 < rows { oy } else { 0 }).min(height);
            if x1 > x0 && y1 > y0 {
                tiles.push(TileRect {
                    index: (j * cols + i) as usize,
                    x: x0,
                    y: y0,
                    width: x1 - x0,
                    height: y1 - y0,
                    cols,
                    rows,
                });
            }
        }
    }
    debug_assert!(tiles.len() <= MAX_VISUAL_TILES, "the tile count is bounded");
    tiles
}

/// A bounded overview derivative.
pub struct AdaptedOverview {
    pub bytes: Vec<u8>,
    pub format: &'static str,
    pub width: u32,
    pub height: u32,
}

/// A native-resolution region derivative with its source coordinates.
pub struct AdaptedTile {
    pub rect: TileRect,
    pub source_width: u32,
    pub source_height: u32,
    /// The dimensions actually encoded (equal to the rect unless a pathological
    /// tile had to be downscaled to fit [`TILE_MAX_BYTES`]).
    pub encoded_width: u32,
    pub encoded_height: u32,
    pub format: &'static str,
    pub bytes: Vec<u8>,
}

/// The complete deterministic derivative set for one source.
pub struct AdaptedDerivatives {
    pub class: VisualKind,
    pub original_width: u32,
    pub original_height: u32,
    pub overview: AdaptedOverview,
    pub tiles: Vec<AdaptedTile>,
}

impl AdaptedDerivatives {
    pub fn tiled(&self) -> bool {
        !self.tiles.is_empty()
    }
}

/// Decode the verified original ONCE and build the overview plus (for a drawing
/// or document) the bounded tile set.
///
/// Error shape is `(code, reason)` matching the resolver's `visual_unavailable`
/// codes (`unsupported_format`, `malformed_image`, `too_large`).
pub fn build_adapted_derivatives(
    bytes: &[u8],
    format_label: &str,
    name_hint: Option<&str>,
    build_tiles: bool,
) -> Result<AdaptedDerivatives, (&'static str, String)> {
    use image::{ImageDecoder, ImageReader};

    let fmt = decodable_image_format(format_label).ok_or_else(|| {
        (
            "unsupported_format",
            format!(
                "This build cannot decode {} images, so the source cannot be analysed.",
                format_label
            ),
        )
    })?;
    let (declared_w, declared_h) = ImageReader::with_format(std::io::Cursor::new(bytes), fmt)
        .into_dimensions()
        .map_err(|e| ("malformed_image", format!("The image could not be read: {}", e)))?;
    if (declared_w as u64) * (declared_h as u64) > VISUAL_SOURCE_MAX_PIXELS {
        return Err((
            "too_large",
            format!(
                "The image declares {}×{} pixels — larger than this app analyses.",
                declared_w, declared_h
            ),
        ));
    }
    let mut decoder = ImageReader::with_format(std::io::Cursor::new(bytes), fmt)
        .into_decoder()
        .map_err(|e| ("malformed_image", format!("The image could not be decoded: {}", e)))?;
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|e| ("malformed_image", format!("The image could not be decoded: {}", e)))?;
    img.apply_orientation(orientation);

    let has_alpha = img.color().has_alpha();
    let lossless = presentation_is_png(format_label, has_alpha);
    let (width, height) = (img.width(), img.height());

    let overview = build_overview(&img, has_alpha, lossless)?;

    let class = classify_visual_source(width, height, format_label, name_hint);
    let mut tiles: Vec<AdaptedTile> = Vec::new();
    if build_tiles && class.needs_tiles() && (width > OVERVIEW_MAX_DIM || height > OVERVIEW_MAX_DIM) {
        for rect in plan_tiles(width, height) {
            let crop = img.crop_imm(rect.x, rect.y, rect.width, rect.height);
            let (tbytes, tformat, tw, th) = encode_bounded_tile(&crop, has_alpha, lossless)?;
            tiles.push(AdaptedTile {
                rect,
                source_width: width,
                source_height: height,
                encoded_width: tw,
                encoded_height: th,
                format: tformat,
                bytes: tbytes,
            });
        }
        // A single tile covering the whole source is not a detail pass.
        if tiles.len() <= 1 {
            tiles.clear();
        }
    }

    Ok(AdaptedDerivatives {
        class,
        original_width: width,
        original_height: height,
        overview,
        tiles,
    })
}

/// The bounded overview: the presentation contract, moved here so the resolver
/// and the ingest worker build the SAME overview.
fn build_overview(
    img: &DynamicImage,
    has_alpha: bool,
    lossless: bool,
) -> Result<AdaptedOverview, (&'static str, String)> {
    let (w, h) = (img.width(), img.height());
    let bounded = if w > VISUAL_PRESENTATION_MAX_DIM || h > VISUAL_PRESENTATION_MAX_DIM {
        img.resize(
            VISUAL_PRESENTATION_MAX_DIM,
            VISUAL_PRESENTATION_MAX_DIM,
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        img.clone()
    };
    let presentation = encode_presentation(&bounded, has_alpha, lossless, 85)
        .map_err(|e| ("malformed_image", format!("The overview image could not be encoded: {}", e)))?;
    let presentation = if presentation.bytes.len() <= VISUAL_PRESENTATION_MAX_BYTES {
        presentation
    } else {
        let fallback = bounded.resize(
            VISUAL_PRESENTATION_FALLBACK_DIM,
            VISUAL_PRESENTATION_FALLBACK_DIM,
            image::imageops::FilterType::Lanczos3,
        );
        let p = encode_presentation(&fallback, has_alpha, lossless, 80).map_err(|e| {
            ("malformed_image", format!("The overview image could not be encoded: {}", e))
        })?;
        if p.bytes.len() > VISUAL_PRESENTATION_MAX_BYTES {
            return Err((
                "too_large",
                "The image cannot be reduced below the size this app analyses.".to_string(),
            ));
        }
        p
    };
    let Presentation { bytes, format, width, height } = presentation;
    Ok(AdaptedOverview { bytes, format, width, height })
}

/// Encode a tile, downscaling ONCE if a pathological crop exceeds the byte bound.
fn encode_bounded_tile(
    crop: &DynamicImage,
    has_alpha: bool,
    lossless: bool,
) -> Result<(Vec<u8>, &'static str, u32, u32), (&'static str, String)> {
    let first = encode_presentation(crop, has_alpha, lossless, 85)
        .map_err(|e| ("malformed_image", format!("A drawing tile could not be encoded: {}", e)))?;
    if first.bytes.len() <= TILE_MAX_BYTES {
        return Ok((first.bytes, first.format, first.width, first.height));
    }
    let smaller = crop.resize(
        TILE_TARGET_DIM,
        TILE_TARGET_DIM,
        image::imageops::FilterType::Lanczos3,
    );
    let second = encode_presentation(&smaller, has_alpha, lossless, 78)
        .map_err(|e| ("malformed_image", format!("A drawing tile could not be encoded: {}", e)))?;
    if second.bytes.len() <= TILE_MAX_BYTES {
        return Ok((second.bytes, second.format, second.width, second.height));
    }
    Err((
        "too_large",
        "A region of the drawing cannot be reduced below the size this app analyses.".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};

    /// A synthetic construction-style drawing:
    ///   • large overview geometry (a floor-plan outline and grid);
    ///   • several labels and dimension lines;
    ///   • a small annotation rendered as a 1-px checkerboard so its detail is
    ///     EXACTLY measurable: it survives a native crop and collapses under the
    ///     1600 px overview downscale;
    ///   • one marker deliberately placed on a tile boundary.
    ///
    /// 4000×3000 is deliberately above both the overview (1600) and the tile
    /// target (1536×2 = 3072), so the grid is 3×2 = 6 native tiles.
    fn synthetic_drawing() -> RgbImage {
        let (w, h) = (4000u32, 3000u32);
        let mut img = RgbImage::from_pixel(w, h, Rgb([250, 250, 250]));
        // Overview geometry: outer wall and a coarse grid.
        for x in 0..w {
            for y in 0..h {
                let border = x < 6 || y < 6 || x + 6 >= w || y + 6 >= h;
                let grid = x % 400 == 0 || y % 400 == 0;
                if border || grid {
                    img.put_pixel(x, y, Rgb([20, 20, 20]));
                }
            }
        }
        // A "dimension" band of solid dark pixels (survives any downscale).
        for x in 200..1200 {
            for y in 250..262 {
                img.put_pixel(x, y, Rgb([0, 0, 120]));
            }
        }
        // Detail marker A: a 1-px checkerboard, 60×60, far inside tile 0.
        paint_checkerboard(&mut img, 260, 700, 60);
        // Detail marker B: a 1-px checkerboard placed ON the first interior
        // tile-boundary column (x ≈ 4000/3 = 1333) so overlap matters.
        paint_checkerboard(&mut img, 1333, 1500, 60);
        img
    }

    fn paint_checkerboard(img: &mut RgbImage, x0: u32, y0: u32, size: u32) {
        for dx in 0..size {
            for dy in 0..size {
                let v = if (dx + dy) % 2 == 0 { 0u8 } else { 255u8 };
                img.put_pixel(x0 + dx, y0 + dy, Rgb([v, v, v]));
            }
        }
    }

    fn encode_png(img: &RgbImage) -> Vec<u8> {
        let mut buf = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut buf), ImageFormat::Png)
            .unwrap();
        buf
    }

    /// Mean absolute difference between adjacent pixels over a region — a
    /// checkerboard has a high value, a blurred (downscaled) one collapses.
    fn adjacent_contrast(img: &image::RgbImage, x0: u32, y0: u32, size: u32) -> f64 {
        let mut total = 0f64;
        let mut n = 0f64;
        for y in y0..(y0 + size).min(img.height()) {
            for x in x0..(x0 + size - 1).min(img.width() - 1) {
                let a = img.get_pixel(x, y)[0] as f64;
                let b = img.get_pixel(x + 1, y)[0] as f64;
                total += (a - b).abs();
                n += 1.0;
            }
        }
        if n == 0.0 { 0.0 } else { total / n }
    }

    #[test]
    fn classification_distinguishes_processing_needs() {
        // A small image gains nothing.
        assert_eq!(
            classify_visual_source(1200, 900, "jpeg", Some("IMG_1234.jpg")),
            VisualKind::OverviewOnly
        );
        // A large JPEG with no drawing token is a photo.
        assert_eq!(
            classify_visual_source(4000, 3000, "jpeg", Some("IMG_5678.jpg")),
            VisualKind::Photograph
        );
        // A large lossless export is a drawing.
        assert_eq!(
            classify_visual_source(4000, 3000, "png", Some("blað.png")),
            VisualKind::Document
        );
        assert_eq!(
            classify_visual_source(4000, 3000, "png", Some("A-101.png")),
            VisualKind::Drawing
        );
        // A named drawing is a drawing even as JPEG.
        assert_eq!(
            classify_visual_source(4000, 3000, "jpeg", Some("grunnplan.jpg")),
            VisualKind::Drawing
        );
        // The name is a hint, not authority: a large JPEG plan-like name still
        // classifies on the name token, but a photo name does not.
        assert!(!VisualKind::Photograph.needs_tiles());
        assert!(VisualKind::Drawing.needs_tiles());
        assert!(VisualKind::Document.needs_tiles());
    }

    #[test]
    fn tile_plan_is_bounded_overlapping_and_covers_the_source() {
        let tiles = plan_tiles(4000, 3000);
        assert!(tiles.len() >= 2, "a large drawing must tile");
        assert!(tiles.len() <= MAX_VISUAL_TILES, "the tile count is bounded");
        assert_eq!(tiles[0].cols, div_ceil(4000, TILE_TARGET_DIM));
        assert_eq!(tiles[0].rows, div_ceil(3000, TILE_TARGET_DIM));

        // Every source pixel is covered by at least one tile.
        let mut covered = vec![false; (4000 * 3000) as usize];
        for t in &tiles {
            for y in t.y..(t.y + t.height) {
                for x in t.x..(t.x + t.width) {
                    covered[(y * 4000 + x) as usize] = true;
                }
            }
        }
        assert!(covered.iter().all(|c| *c), "the tile union must cover the whole source");

        // An unbounded source is still bounded: the grid is clamped to 4×4.
        let huge = plan_tiles(40000, 40000);
        assert_eq!(huge.len(), MAX_VISUAL_TILES);
    }

    #[test]
    fn overview_blurs_the_detail_that_a_tile_retains() {
        // RED-FIRST: the overview loses the checkerboard detail; a native tile
        // keeps the exact source pixels containing it.
        let img = synthetic_drawing();
        let bytes = encode_png(&img);
        let derived = build_adapted_derivatives(&bytes, "png", Some("A-101 plan.png"), true).unwrap();
        assert!(derived.tiled(), "the synthetic drawing must be tiled");
        assert_eq!(derived.class, VisualKind::Drawing);

        // Decode the overview and measure the contrast where marker A lived.
        // Marker A is at (260,700) in a 4000×3000 source; the overview is scaled
        // to 1600 on the long edge, so the marker's overview location is scaled.
        let overview_img = image::load_from_memory(&derived.overview.bytes)
            .unwrap()
            .to_rgb8();
        let scale = derived.overview.width as f64 / 4000.0;
        let ox = (260.0 * scale) as u32;
        let oy = (700.0 * scale) as u32;
        let overview_contrast = adjacent_contrast(&overview_img, ox, oy, 30);

        // The tile containing marker A keeps the checkerboard at native detail.
        let tile = derived
            .tiles
            .iter()
            .find(|t| {
                t.rect.x <= 260
                    && 260 + 60 <= t.rect.x + t.rect.width
                    && t.rect.y <= 700
                    && 700 + 60 <= t.rect.y + t.rect.height
            })
            .expect("a tile must fully contain marker A");
        assert_eq!(tile.encoded_width, tile.rect.width, "marker A's tile is native, not downscaled");
        let tile_img = image::load_from_memory(&tile.bytes).unwrap().to_rgb8();
        let tx = 260 - tile.rect.x;
        let ty = 700 - tile.rect.y;
        let tile_contrast = adjacent_contrast(&tile_img, tx, ty, 30);

        assert!(
            tile_contrast > 150.0,
            "the native tile must retain the checkerboard contrast (got {tile_contrast})"
        );
        assert!(
            overview_contrast < tile_contrast / 3.0,
            "the overview must demonstrably lose the detail (overview {overview_contrast} vs tile {tile_contrast})"
        );

        // The tile pixels are BYTE-IDENTICAL to the source crop — the exact
        // evidence is retained, not an approximation.
        for y in 0..tile.rect.height {
            for x in 0..tile.rect.width {
                let src = img.get_pixel(tile.rect.x + x, tile.rect.y + y);
                let got = tile_img.get_pixel(x, y);
                assert_eq!(src, got, "tile pixel ({x},{y}) must equal the source pixel");
            }
        }
    }

    #[test]
    fn a_boundary_annotation_is_fully_contained_by_a_tile() {
        // Marker B sits on the first interior tile boundary; the overlap must
        // ensure the whole 60×60 marker is inside at least one tile.
        let img = synthetic_drawing();
        let bytes = encode_png(&img);
        let derived = build_adapted_derivatives(&bytes, "png", Some("A-101 plan.png"), true).unwrap();
        let contained = derived.tiles.iter().any(|t| {
            t.rect.x <= 1333
                && 1333 + 60 <= t.rect.x + t.rect.width
                && t.rect.y <= 1500
                && 1500 + 60 <= t.rect.y + t.rect.height
        });
        assert!(contained, "a boundary annotation must be fully inside one tile via overlap");
    }

    #[test]
    fn a_photograph_is_not_tiled_and_is_not_upscaled() {
        // A large JPEG photo: no tiles.
        let img = RgbImage::from_fn(4000, 3000, |x, y| Rgb([(x % 255) as u8, (y % 255) as u8, 100]));
        let bytes = {
            let mut buf = Vec::new();
            img.write_to(&mut std::io::Cursor::new(&mut buf), ImageFormat::Jpeg).unwrap();
            buf
        };
        let derived = build_adapted_derivatives(&bytes, "jpeg", Some("IMG_0001.jpg"), true).unwrap();
        assert_eq!(derived.class, VisualKind::Photograph);
        assert!(!derived.tiled(), "a photo is analysed as a whole, not tiled");
        assert!(derived.overview.width <= OVERVIEW_MAX_DIM, "the overview never upscales");
        assert!(derived.overview.width < 4000, "the overview is a bounded derivative");
    }
}
