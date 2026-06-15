/**
 * Model Compression Utility for Gunnars Notebook
 *
 * This script compresses AI model files (.gguf) using zstd compression
 * for production distribution. The compressed .pak files are smaller
 * for faster downloads and can be bundled with the installer.
 *
 * Usage:
 *   npx ts-node scripts/compress-models.ts [input_dir] [output_dir]
 *
 * Example:
 *   npx ts-node scripts/compress-models.ts ./models ./src-tauri/resources
 *
 * Requirements:
 *   - zstd must be installed (for Windows: install via MSYS2 or chocolatey)
 *   - Or use the Node.js implementation below
 */

import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execSync } from 'child_process';

// Configuration
const COMPRESSION_LEVEL = 19; // zstd compression level (1-22, higher = better compression)
const MODEL_EXTENSIONS = ['.gguf'];

interface ModelInfo {
  name: string;
  originalSize: number;
  compressedSize: number;
  compressionRatio: number;
  sha256: string;
}

/**
 * Calculate SHA256 hash of a file using streams for large files
 */
async function calculateSHA256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (data) => hash.update(data));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}

/**
 * Format bytes to human readable
 */
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * Compress a file using zstd command line tool
 */
function compressWithZstd(inputPath: string, outputPath: string): void {
  console.log(`  Compressing with zstd (level ${COMPRESSION_LEVEL})...`);

  // Try using zstd command line tool
  try {
    execSync(`zstd -${COMPRESSION_LEVEL} -f "${inputPath}" -o "${outputPath}"`, {
      stdio: 'inherit',
    });
    return;
  } catch {
    console.log('  zstd command not found, trying alternative methods...');
  }

  // Try using pzstd (parallel zstd)
  try {
    execSync(`pzstd -${COMPRESSION_LEVEL} -f "${inputPath}" -o "${outputPath}"`, {
      stdio: 'inherit',
    });
    return;
  } catch {
    // Continue to error
  }

  throw new Error(
    'zstd compression tool not found. Please install zstd:\n' +
      '  Windows (MSYS2): pacman -S mingw-w64-x86_64-zstd\n' +
      '  Windows (Chocolatey): choco install zstd\n' +
      '  macOS: brew install zstd\n' +
      '  Linux: apt install zstd'
  );
}

/**
 * Process a single model file
 */
async function processModel(inputPath: string, outputDir: string): Promise<ModelInfo> {
  const fileName = path.basename(inputPath);
  const pakName = fileName.replace(/\.gguf$/i, '.pak');
  const outputPath = path.join(outputDir, pakName);

  console.log(`\nProcessing: ${fileName}`);

  // Get original file stats
  const originalStats = fs.statSync(inputPath);
  console.log(`  Original size: ${formatBytes(originalStats.size)}`);

  // Calculate SHA256 of original file
  console.log('  Calculating SHA256 hash...');
  const sha256 = await calculateSHA256(inputPath);
  console.log(`  SHA256: ${sha256}`);

  // Compress
  compressWithZstd(inputPath, outputPath);

  // Get compressed file stats
  const compressedStats = fs.statSync(outputPath);
  const ratio = ((1 - compressedStats.size / originalStats.size) * 100).toFixed(1);

  console.log(`  Compressed size: ${formatBytes(compressedStats.size)}`);
  console.log(`  Compression ratio: ${ratio}% smaller`);
  console.log(`  Output: ${outputPath}`);

  return {
    name: fileName,
    originalSize: originalStats.size,
    compressedSize: compressedStats.size,
    compressionRatio: parseFloat(ratio),
    sha256,
  };
}

/**
 * Generate a checksums file for use in llama_server.rs
 */
function generateChecksumsFile(models: ModelInfo[], outputDir: string): void {
  const checksumsPath = path.join(outputDir, 'model_checksums.txt');

  let content = '# Model Checksums for Verkis Project Management\n';
  content += '# Copy these values into llama_server.rs PRIMARY_MODEL_SHA256 and SECONDARY_MODEL_SHA256\n';
  content += `# Generated: ${new Date().toISOString()}\n\n`;

  for (const model of models) {
    content += `# ${model.name}\n`;
    content += `# Original: ${formatBytes(model.originalSize)}, Compressed: ${formatBytes(model.compressedSize)} (${model.compressionRatio}% smaller)\n`;
    content += `const ${model.name.toUpperCase().replace(/[.-]/g, '_')}_SHA256: &str = "${model.sha256}";\n\n`;
  }

  fs.writeFileSync(checksumsPath, content);
  console.log(`\nChecksums file written to: ${checksumsPath}`);
}

/**
 * Main function
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const inputDir = args[0] || './models';
  const outputDir = args[1] || './src-tauri/resources';

  console.log('='.repeat(60));
  console.log('Verkis Model Compression Utility');
  console.log('='.repeat(60));
  console.log(`Input directory:  ${inputDir}`);
  console.log(`Output directory: ${outputDir}`);

  // Validate input directory
  if (!fs.existsSync(inputDir)) {
    console.error(`\nError: Input directory not found: ${inputDir}`);
    console.error('\nUsage: npx ts-node scripts/compress-models.ts [input_dir] [output_dir]');
    process.exit(1);
  }

  // Create output directory if needed
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Find model files
  const files = fs.readdirSync(inputDir);
  const modelFiles = files.filter((f) =>
    MODEL_EXTENSIONS.some((ext) => f.toLowerCase().endsWith(ext))
  );

  if (modelFiles.length === 0) {
    console.error(`\nNo model files (${MODEL_EXTENSIONS.join(', ')}) found in ${inputDir}`);
    process.exit(1);
  }

  console.log(`\nFound ${modelFiles.length} model file(s):`);
  modelFiles.forEach((f) => console.log(`  - ${f}`));

  // Process each model
  const results: ModelInfo[] = [];
  for (const modelFile of modelFiles) {
    const inputPath = path.join(inputDir, modelFile);
    try {
      const result = await processModel(inputPath, outputDir);
      results.push(result);
    } catch (error) {
      console.error(`\nError processing ${modelFile}:`, error);
    }
  }

  // Generate checksums file
  if (results.length > 0) {
    generateChecksumsFile(results, outputDir);
  }

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('SUMMARY');
  console.log('='.repeat(60));

  let totalOriginal = 0;
  let totalCompressed = 0;

  for (const model of results) {
    totalOriginal += model.originalSize;
    totalCompressed += model.compressedSize;
  }

  console.log(`Total original size:   ${formatBytes(totalOriginal)}`);
  console.log(`Total compressed size: ${formatBytes(totalCompressed)}`);
  console.log(`Space saved:           ${formatBytes(totalOriginal - totalCompressed)} (${((1 - totalCompressed / totalOriginal) * 100).toFixed(1)}%)`);

  // Check installer size limit
  const INSTALLER_LIMIT = 2 * 1024 * 1024 * 1024; // 2GB
  if (totalCompressed > INSTALLER_LIMIT) {
    console.log('\n');
    console.log('WARNING: Compressed models exceed 2GB installer limit!');
    console.log('The models must be distributed separately from the installer.');
    console.log('Place them in a "models" folder alongside the installer.');
  } else {
    console.log('\n');
    console.log('Compressed models fit within 2GB installer limit.');
    console.log('You can bundle them in tauri.conf.json resources.');
  }
}

main().catch(console.error);
