const sharp = require('sharp');
const path = require('path');

const inputPath = path.join(__dirname, '../src-tauri/icons/AI Notebook.png');
const outputPath = path.join(__dirname, '../src-tauri/icons/AI-Notebook-Square.png');

async function resizeImage() {
    // Read the image metadata to get dimensions
    const metadata = await sharp(inputPath).metadata();
    console.log(`Original dimensions: ${metadata.width}x${metadata.height}`);

    // Calculate the size (use the larger dimension)
    const size = Math.max(metadata.width, metadata.height);

    // Resize to square with the larger dimension, center-cropping
    await sharp(inputPath)
        .resize(size, size, {
            fit: 'cover',
            position: 'center'
        })
        .toFile(outputPath);

    console.log(`Created square image: ${outputPath} (${size}x${size})`);

    // Now generate icons using tauri icon command
    const { execSync } = require('child_process');
    try {
        execSync(`npx tauri icon "${outputPath}"`, { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
        console.log('Icons generated successfully!');
    } catch (e) {
        console.error('Failed to generate icons:', e.message);
    }
}

resizeImage().catch(console.error);
