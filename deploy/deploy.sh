#!/bin/bash
# Collabryx Deployment Script for Ubuntu 22.04 (AWS EC2)

# Exit on error
set -e

# Configuration
PROJECT_DIR="/home/ubuntu/collabryx"
NGINX_CONF_PATH="/etc/nginx/sites-available/default"

echo "🚀 Starting Collabryx deployment..."

# 1. Update system and install initial tools
echo "📦 Installing system dependencies..."
sudo apt-get update
sudo apt-get install -y \
    ca-certificates \
    curl \
    gnupg \
    lsb-release \
    build-essential \
    git \
    nginx

# 2. Add SWAP space for memory-intensive builds (Prevents freezing)
if ! [ -f /swapfile ]
then
    echo "💾 Creating 2GB SWAP file for memory stability..."
    sudo fallocate -l 2G /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
    sudo swapon /swapfile
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi

# 3. Install Docker Engine (Required for code execution)
if ! command -v docker &> /dev/null
then
    echo "🐋 Installing Docker Engine via Official Script..."
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    
    echo "⚙️ Configuring Docker permissions..."
    # Group membership is the correct mechanism. A previous version of this script also ran
    # `chmod 666 /var/run/docker.sock`, which makes the Docker socket world-writable —
    # and write access to that socket is equivalent to root on the host, since it can start
    # a container that mounts /. The chmod existed only to avoid logging out and back in;
    # `sg docker` below achieves the same thing for this session without weakening the box.
    sudo usermod -aG docker ubuntu
    rm get-docker.sh

    echo "ℹ️  'ubuntu' was added to the docker group. The PM2 step below runs under a"
    echo "   docker-group shell so this works immediately without a re-login."
fi

# Verify Docker installation
if command -v docker &> /dev/null
then
    echo "✅ Docker is installed and ready: $(docker --version)"
else
    echo "❌ ERROR: Docker installation failed. Please check the logs."
    exit 1
fi

echo "📥 Pre-pulling language images (this might take a few minutes)..."
sudo docker pull node:18-alpine
sudo docker pull python:3-alpine
sudo docker pull eclipse-temurin:17-jdk-alpine
sudo docker pull frolvlad/alpine-gxx
sudo docker pull busybox

# 3. Install Node.js (v20 LTS recommended)
if ! command -v node &> /dev/null
then
    echo "Installing Node.js..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs
fi

# 3. Install PM2 globally
if ! command -v pm2 &> /dev/null
then
    echo "Installing PM2..."
    sudo npm install -g pm2
fi

# 4. Clone repository (assuming user has already cloned to $PROJECT_DIR)
# If not, use: git clone <repo_url> $PROJECT_DIR
cd $PROJECT_DIR

# 6. Install Backend dependencies and Build
echo "📦 Setting up Backend..."
cd backend
npm install
# Increase memory limit for compilation
export NODE_OPTIONS="--max-old-space-size=2048"
npm run build 

# 7. Install Frontend dependencies and Build
echo "📦 Setting up Frontend..."
cd ../frontend
npm install
# Ensure fresh assets (favicon)
rm -rf dist
# Increase memory limit for compilation
export NODE_OPTIONS="--max-old-space-size=2048"
npm run build

# 8. Configure Nginx
echo "⚙️ Configuring Nginx reverse proxy..."
sudo cp ../deploy/nginx.conf $NGINX_CONF_PATH
sudo nginx -t
sudo service nginx restart

# 9. Fix permissions (Nginx needs access to /home/ubuntu)
echo "🛡️ Fixing home directory permissions for Nginx..."
sudo chmod +x /home/ubuntu

# 8. Start Backend with PM2
echo "🔥 Launching backend with PM2..."
cd ..

# Fail early with a clear message rather than letting the backend exit on a missing secret.
if [ ! -f backend/.env ]; then
    echo "❌ ERROR: backend/.env is missing. Copy .env.example and fill in MONGO_URI and JWT_SECRET."
    exit 1
fi
if ! grep -q '^JWT_SECRET=.\+' backend/.env; then
    echo "❌ ERROR: JWT_SECRET is not set in backend/.env. The backend refuses to start without it."
    exit 1
fi

# `sg docker` runs this command with the docker group active, so PM2 inherits access to
# the Docker socket on a first install without needing a re-login.
sg docker -c "pm2 start deploy/ecosystem.config.js --env production"
pm2 save
sudo pm2 startup systemd -u ubuntu --hp /home/ubuntu

echo "✅ Collabryx deployment complete!"
echo "📍 Port 80 (HTTP) is now proxied to Node.js on port 3000."
echo "✨ Visit your EC2 Public IP to start collaborating."
