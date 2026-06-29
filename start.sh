#!/bin/bash

# Clear terminal screen
clear

# Premium Terminal ASCII Art
echo -e "\033[1;36m"
echo "  ========================================================"
echo "    İstanbul Metrobüs GPX Simülasyonu & Arayüzü"
echo "  ========================================================"
echo -e "\033[0m"
echo -e "\033[32m[1/2]\033[0m Yerel HTTP Sunucusu başlatılıyor (Port: 8000)..."

# Check if port 8000 is in use and clean it if necessary
if lsof -Pi :8000 -sTCP:LISTEN -t >/dev/null ; then
    echo -e "\033[33m[BİLGİ]\033[0m Port 8000 kullanımda, eski sunucu süreci temizleniyor..."
    kill -9 $(lsof -t -i:8000) 2>/dev/null
    sleep 1
fi

# Start python HTTP server in the background
python3 -m http.server 8000 > /dev/null 2>&1 &
SERVER_PID=$!

# Wait for server to boot up
sleep 1.5

echo -e "\033[32m[2/2]\033[0m Tarayıcı otomatik olarak açılıyor..."
# Open browser on macOS
open "http://localhost:8000"

echo ""
echo -e "\033[1;32m✓ Proje başarıyla çalıştırıldı!\033[0m"
echo -e "Arayüze manuel gitmek için: \033[4;36mhttp://localhost:8000\033[0m"
echo -e "Sunucuyu kapatmak için terminalde \033[1;31mCtrl+C\033[0m tuşlarına basın."
echo ""

# Handle clean exit on script termination
cleanup() {
    echo -e "\n\033[33m[BİLGİ]\033[0m Sunucu kapatılıyor (PID: $SERVER_PID)..."
    kill $SERVER_PID 2>/dev/null
    echo -e "\033[32m✓ Kapatıldı. İyi testler!\033[0m"
    exit 0
}

trap cleanup SIGINT SIGTERM

# Keep script running to listen for Ctrl+C
while true; do
    sleep 1
done
