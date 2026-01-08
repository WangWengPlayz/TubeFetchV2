# YouTube Video Downloader with PO Token

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV/blob/master/youtube_Po_Token_download_ffmpeg_merge_AV.ipynb)

A Jupyter notebook for downloading YouTube videos and audio streams, then merging them using FFmpeg. This project uses the `youtube-po-token-generator` to bypass YouTube's restrictions and `pytubefix` for downloading.

## Features

- Generate PO tokens to access YouTube content
- Download separate video and audio streams
- Merge streams into a single MP4 file using FFmpeg
- View all available streams for a video
- Works in Google Colab or local Jupyter environments

## Prerequisites

- Python 3.x
- Node.js and npm (for PO token generator)
- FFmpeg
- Jupyter Notebook or Google Colab

## Installation

### 1. Install the PO Token Generator

```bash
npm install -g youtube-po-token-generator
```

### 2. Install Python Dependencies

```bash
pip install pytubefix
```

### 3. Install FFmpeg

**On Ubuntu/Debian:**
```bash
apt install ffmpeg
```

**On macOS:**
```bash
brew install ffmpeg
```

**On Windows:**
Download from [ffmpeg.org](https://ffmpeg.org/download.html)

## Usage

### Step 1: Generate PO Token

Run the token generator to authenticate:

```bash
youtube-po-token-generator
```

This will generate the necessary tokens for accessing YouTube content.

### Step 2: Download Video and Audio

```python
from pytubefix import YouTube
from pytubefix.cli import on_progress

# Enter your YouTube URL
url = "https://www.youtube.com/watch?v=VIDEO_ID"

# Initialize YouTube object with PO token
yt = YouTube(url, use_po_token=True)
print(yt.title)

# List all available streams
for i, stream in enumerate(yt.streams):
    print(i, stream)
```

### Step 3: Download Specific Streams

```python
# Download video stream (e.g., stream index 1)
yt.streams[1].download()

# Download audio stream (e.g., stream index 16)
yt.streams[16].download()
```

### Step 4: Merge Video and Audio

```bash
ffmpeg -i "video_file.mp4" -i "audio_file.mp4" -c:v copy -c:a aac "output_file.mp4"
```

Replace `video_file.mp4`, `audio_file.mp4`, and `output_file.mp4` with your actual filenames.

## Stream Selection Tips

- Lower index numbers typically have lower quality
- Video-only streams don't contain audio
- Audio-only streams don't contain video
- Choose streams based on your desired resolution and format
- Common video formats: mp4, webm
- Common audio formats: mp4 (AAC), webm (Opus)

## Troubleshooting

### "Sign in to confirm you're not a bot" Error

If you encounter this error, regenerate your PO token:

```bash
youtube-po-token-generator
```

### FFmpeg Not Found

Ensure FFmpeg is installed and added to your system PATH.

### Download Fails

- Check your internet connection
- Verify the YouTube URL is correct and accessible
- Ensure the video isn't age-restricted or private
- Try regenerating the PO token

## Credits

- [youtube-po-token-generator](https://github.com/YunzheZJU/youtube-po-token-generator) by YunzheZJU
- [pytubefix](https://github.com/JuanBindez/pytubefix) - Python library for YouTube downloads
- [FFmpeg](https://ffmpeg.org/) - Multimedia framework for stream merging

## Legal Disclaimer

This tool is for educational and personal use only. Please respect YouTube's Terms of Service and copyright laws. Do not use this tool to download copyrighted content without permission. The authors are not responsible for any misuse of this software.

## License

MIT License - feel free to use and modify as needed.

## Contributing

Contributions, issues, and feature requests are welcome! Feel free to check the issues page.