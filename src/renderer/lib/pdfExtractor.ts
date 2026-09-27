/**
 * PDF Text Extraction Utility
 *
 * Uses pdf.js (pdfjs-dist) to extract text from PDF files in the browser.
 * This is necessary because FileReader.readAsText() returns raw binary data for PDFs.
 */

import * as pdfjsLib from 'pdfjs-dist';

/**
 * Point pdfjs at the bundled worker. ONE owner: both the text extractor and the
 * Phase 3.77 visual page renderer call this, so the worker URL cannot drift
 * between two configurations.
 */
export function ensurePdfjsWorker(): void {
  if (pdfjsLib.GlobalWorkerOptions.workerSrc) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.mjs',
    import.meta.url
  ).toString();
}

// Configure the worker - use the bundled worker
ensurePdfjsWorker();

/**
 * Extract text content from a PDF file
 * @param file - The PDF File object
 * @returns Promise<string> - The extracted text content
 */
export async function extractTextFromPDF(file: File): Promise<string> {
  try {
    // Read file as ArrayBuffer
    const arrayBuffer = await file.arrayBuffer();

    // Load the PDF document with CMap and Standard Font support
    // This fixes "undefined function: 32" and missing text issues
    const pdf = await pdfjsLib.getDocument({
      data: arrayBuffer,
      cMapUrl: `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/standard_fonts/`,
    }).promise;

    const textParts: string[] = [];

    // Extract text from each page
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();

      // Combine text items into a single string with smart spacing
      // We look at the 'transform' property to detect large gaps which imply newlines or columns
      let lastY = -1;
      let pageText = '';
      
      const items = textContent.items as any[];
      // Sort items by vertical position (top to bottom) then horizontal (left to right)
      items.sort((a, b) => {
        const yDiff = b.transform[5] - a.transform[5]; // Sort by Y (descending for top-to-bottom)
        if (Math.abs(yDiff) > 5) return yDiff; // Significant Y difference
        return a.transform[4] - b.transform[4]; // Sort by X (ascending for left-to-right)
      });

      for (const item of items) {
        const str = item.str;
        // Skip empty strings
        if (!str.trim()) continue;

        const currentY = item.transform[5];
        
        // If Y changes significantly, add a newline
        if (lastY !== -1 && Math.abs(currentY - lastY) > 5) {
          pageText += '\n';
        } else if (pageText.length > 0 && !pageText.endsWith(' ') && !pageText.endsWith('\n')) {
          // Add space between words on the same line
          pageText += ' ';
        }

        pageText += str;
        lastY = currentY;
      }

      if (pageText.trim()) {
        textParts.push(`[Page ${pageNum}]\n${pageText}`);
      }
    }

    const fullText = textParts.join('\n\n');

    if (!fullText.trim()) {
      throw new Error('PDF appears to be empty or contains only images (no extractable text)');
    }

    return fullText;
  } catch (error) {
    console.error('PDF extraction error:', error);
    throw new Error(`Failed to extract text from PDF: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Check if a file is a PDF
 */
export function isPDF(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

/**
 * Extract text from any supported file type
 * @param file - The File object
 * @returns Promise<string> - The extracted text content
 */
export async function extractTextFromFile(file: File): Promise<string> {
  if (isPDF(file)) {
    return extractTextFromPDF(file);
  }

  // For text files, just read as text
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (!content || content.trim().length === 0) {
        reject(new Error('File is empty'));
        return;
      }
      resolve(content);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}



