# Setup Guide: Gunnars Notebook with Ollama

This guide covers installing Gunnars Notebook using the setup.exe installer and configuring the required local AI environment via Ollama.

---

## Prerequisites

- Windows 10 or 11 (64-bit)
- 16GB RAM minimum (32GB recommended for optimal AI performance)
- 10GB free disk space (mostly for AI models)
- Administrator privileges for installation

---

## Installation Steps

### Step 1: Install Ollama (AI Engine)

Gunnars Notebook relies on Ollama to run local AI models efficiently.

1. Download Ollama from [ollama.com](https://ollama.com/download/windows).
2. Run the installer (`OllamaSetup.exe`).
3. Once installed, verify it's running by opening PowerShell and typing:
   ```powershell
   ollama --version
   ```

### Step 2: Download Required AI Models

The application uses a specialized multi-model architecture. You need to pull these models before using the AI features.

Open PowerShell and run the following commands (one by one or paste as a block):

```powershell
# 1. Router (Fast, low memory) - Used for intent classification
ollama pull qwen2.5:1.5b

# 2. Worker (Medium, balanced) - Used for most agent tasks
ollama pull qwen3:4b

# 3. Vision (OCR & Image Analysis) - Used for reading documents/images
ollama pull qwen3-vl:4b

# 4. Heavy (Smart, high memory) - Used for complex synthesis
ollama pull qwen2.5:7b-instruct

# 5. Embedding (Vector Search) - Used for Knowledge Base
ollama pull nomic-embed-text
```

*Note: The initial download may take some time depending on your internet speed (total ~10GB).*

### Step 3: Install Gunnars Notebook

1. Run `setup.exe` (Gunnars Notebook Installer).
2. Follow the installer wizard.
3. The application installs to `C:\Program Files\Gunnars Notebook\`.

**Installer size**: ~50 MB (binaries only)

---

## Verification

1. Launch **Gunnars Notebook** from the Start Menu or Desktop shortcut.
2. The application will automatically connect to your local Ollama instance.
3. Check the status indicator in the bottom-right corner (Insights Panel).
   - Green dot: AI System Operational.
   - Red/Yellow dot: Check if Ollama is running (`ollama serve`).

---

## Troubleshooting

### "Ollama not detected"

1. Ensure Ollama is running in the system tray.
2. Open PowerShell and run `ollama serve`.
3. Restart Gunnars Notebook.

### "Model not found" errors

If the AI fails to respond, you might be missing a specific model. Check the logs or run the `ollama pull` commands again to ensure all 5 models are present.
