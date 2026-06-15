/**
 * Multi-Modal Input Support
 * 
 * Handles image uploads and multi-modal AI interactions.
 */

import { ollamaService } from './ollamaService';

/**
 * Supported image types
 */
export const SUPPORTED_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/tiff'
] as const;

export type SupportedImageType = typeof SUPPORTED_IMAGE_TYPES[number];

/**
 * Multi-modal input types
 */
export type MultiModalInput =
  | { type: 'text'; content: string }
  | { type: 'image'; content: string; mimeType: SupportedImageType }
  | { type: 'mixed'; content: Array<{ type: 'text' | 'image'; content: string }> };

/**
 * Image processing options
 */
export interface ImageProcessOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  format?: 'jpeg' | 'png' | 'webp';
}

/**
 * Multi-Modal Input Handler
 */
export class MultiModalInputHandler {
  private maxFileSize = 10 * 1024 * 1024; // 10MB
  private defaultImageOptions: ImageProcessOptions = {
    maxWidth: 2048,
    maxHeight: 2048,
    quality: 0.85,
    format: 'jpeg'
  };

  /**
   * Check if file is a supported image
   */
  isSupportedImage(file: File): boolean {
    return SUPPORTED_IMAGE_TYPES.includes(file.type as SupportedImageType);
  }

  /**
   * Convert file to base64
   */
  async fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Convert blob to base64
   */
  async blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  /**
   * Extract base64 data from data URL
   */
  extractBase64Data(dataUrl: string): { mimeType: string; data: string } {
    const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!matches) {
      throw new Error('Invalid data URL format');
    }
    return {
      mimeType: matches[1],
      data: matches[2]
    };
  }

  /**
   * Validate image file
   */
  validateImage(file: File): { valid: boolean; error?: string } {
    if (!this.isSupportedImage(file)) {
      return { valid: false, error: `Unsupported image type: ${file.type}` };
    }
    if (file.size > this.maxFileSize) {
      return { valid: false, error: `File too large: ${(file.size / 1024 / 1024).toFixed(2)}MB (max: 10MB)` };
    }
    return { valid: true };
  }

  /**
   * Process image for upload (resize if necessary)
   */
  async processImage(file: File, options?: ImageProcessOptions): Promise<string> {
    const opts = { ...this.defaultImageOptions, ...options };

    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;

        // Resize if necessary
        if (width > opts.maxWidth!) {
          height = Math.round(height * (opts.maxWidth! / width));
          width = opts.maxWidth!;
        }
        if (height > opts.maxHeight!) {
          width = Math.round(width * (opts.maxHeight! / height));
          height = opts.maxHeight!;
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not get canvas context'));
          return;
        }

        // Draw resized image
        ctx.drawImage(img, 0, 0, width, height);

        // Export as data URL
        const dataUrl = canvas.toDataURL(opts.format!, opts.quality!);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = URL.createObjectURL(file);
    });
  }

  /**
   * Handle image upload
   */
  async handleImageUpload(
    file: File,
    options?: ImageProcessOptions
  ): Promise<{ base64: string; mimeType: string; width?: number; height?: number }> {
    // Validate
    const validation = this.validateImage(file);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    // Process image
    const base64 = await this.processImage(file, options);
    const { mimeType, data } = this.extractBase64Data(base64);

    // Get dimensions
    const dimensions = await this.getImageDimensions(file);

    return {
      base64: data,
      mimeType,
      ...dimensions
    };
  }

  /**
   * Get image dimensions
   */
  async getImageDimensions(file: File): Promise<{ width: number; height: number }> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.width, height: img.height });
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = URL.createObjectURL(file);
    });
  }

  /**
   * Analyze image with AI
   */
  async analyzeImage(
    imageBase64: string,
    prompt: string,
    mimeType: string = 'image/jpeg'
  ): Promise<string> {
    // Ensure proper format for Ollama
    const fullImageData = `data:${mimeType};base64,${imageBase64}`;

    return await ollamaService.analyzeImage(
      fullImageData,
      prompt
    );
  }

  /**
   * Extract text from image (OCR)
   */
  async extractTextFromImage(
    file: File | Blob,
    options?: ImageProcessOptions
  ): Promise<string> {
    const base64 = file instanceof File
      ? await this.processImage(file, options)
      : await this.blobToBase64(file);

    // Extract just the base64 data part (remove data:mime/type;base64, prefix if present)
    const { data } = this.extractBase64Data(base64);

    return await ollamaService.performOCR(data);
  }

  /**
   * Create a vision prompt for analysis
   */
  createVisionPrompt(
    userQuestion: string,
    context?: {
      documentType?: string;
      focusArea?: string;
      expectedOutput?: 'summary' | 'detailed' | 'action-items';
    }
  ): string {
    let prompt = userQuestion;

    if (context?.documentType) {
      prompt = `[Document Type: ${context.documentType}]\n\n${prompt}`;
    }
    if (context?.focusArea) {
      prompt += `\n\nFocus specifically on: ${context.focusArea}`;
    }
    if (context?.expectedOutput) {
      prompt += `\n\nProvide a ${context.expectedOutput} analysis.`;
    }

    return prompt;
  }

  /**
   * Build multi-modal prompt for Ollama
   */
  buildMultiModalPrompt(
    inputs: MultiModalInput,
    systemPrompt?: string
  ): { prompt: string; images: string[] } {
    let prompt = '';
    const images: string[] = [];

    if (inputs.type === 'text') {
      prompt = inputs.content;
    } else if (inputs.type === 'image') {
      const fullImageData = inputs.content.startsWith('data:')
        ? inputs.content
        : `data:${inputs.mimeType};base64,${inputs.content}`;
      images.push(fullImageData);
      prompt = `Analyze this image:\n\n${inputs.content}`;
    } else if (inputs.type === 'mixed') {
      const textParts: string[] = [];

      for (const item of inputs.content) {
        if (item.type === 'image') {
          const fullImageData = item.content.startsWith('data:')
            ? item.content
            : `data:image/jpeg;base64,${item.content}`;
          images.push(fullImageData);
          textParts.push(`[Image ${images.length}]`);
        } else {
          textParts.push(item.content);
        }
      }

      prompt = textParts.join('\n\n');
    }

    if (systemPrompt) {
      prompt = `${systemPrompt}\n\n${prompt}`;
    }

    return { prompt, images };
  }
}

/**
 * Voice Input Handler
 */
export class VoiceInputHandler {
  private recognition: any | null = null;
  private isSupported: boolean;

  constructor() {
    this.isSupported = this.checkSupport();
    if (this.isSupported) {
      this.initRecognition();
    }
  }

  private checkSupport(): boolean {
    return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
  }

  private initRecognition(): void {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    this.recognition = new SpeechRecognition();
    this.recognition.continuous = false;
    this.recognition.interimResults = true;
    this.recognition.lang = 'en-US';
  }

  /**
   * Check if voice input is supported
   */
  isVoiceSupported(): boolean {
    return this.isSupported;
  }

  /**
   * Start voice recognition
   */
  start(
    onResult: (text: string, isFinal: boolean) => void,
    onError?: (error: string) => void
  ): boolean {
    if (!this.recognition) {
      onError?.('Voice recognition not supported');
      return false;
    }

    this.recognition.onresult = (event: any) => {
      const result = event.results[event.results.length - 1];
      const text = result[0].transcript;
      onResult(text, result.isFinal);
    };

    this.recognition.onerror = (event: any) => {
      onError?.(event.error);
    };

    this.recognition.onend = () => {
      // Auto-restart if configured for continuous mode
    };

    try {
      this.recognition.start();
      return true;
    } catch (error) {
      onError?.('Failed to start voice recognition');
      return false;
    }
  }

  /**
   * Stop voice recognition
   */
  stop(): void {
    this.recognition?.stop();
  }
}

// Export singleton instances
export const multiModalHandler = new MultiModalInputHandler();
export const voiceInputHandler = new VoiceInputHandler();

// Utility functions
export function isMultiModalSupported(): boolean {
  return 'FileReader' in window;
}

export function isVoiceSupported(): boolean {
  return voiceInputHandler.isVoiceSupported();
}

export async function prepareImageForAI(
  file: File,
  options?: ImageProcessOptions
): Promise<{ data: string; mimeType: string }> {
  const result = await multiModalHandler.handleImageUpload(file, options);
  return {
    data: result.base64,
    mimeType: result.mimeType
  };
}



