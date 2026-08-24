#!/bin/bash
clear
echo ""
echo "  =================================="
echo "    UNI-SPHERE — Starting Backend"
echo "    Powered by Google Gemini (FREE)"
echo "  =================================="
echo ""

if ! command -v node &> /dev/null; then
    echo "  ERROR: Node.js not installed!"
    echo "  Download from: https://nodejs.org"
    exit 1
fi
echo "  Node.js: OK"

if [ ! -f ".env" ]; then
    cp .env.example .env
    echo ""
    echo "  ============================================"
    echo "   GET YOUR FREE GEMINI API KEY:"
    echo "   1. Go to: https://aistudio.google.com/app/apikey"
    echo "   2. Sign in with Gmail"
    echo "   3. Click Create API Key"
    echo "   4. Paste it into the .env file"
    echo "  ============================================"
    echo ""
    if command -v nano &> /dev/null; then nano .env; fi
    read -p "  Press Enter once your key is saved..."
fi

if [ ! -d "node_modules" ]; then
    echo "  Installing dependencies..."
    npm install
fi

echo ""
echo "  Starting Uni-Sphere on http://localhost:3000"
echo "  Keep this window open while using the extension!"
echo ""
node server.js
