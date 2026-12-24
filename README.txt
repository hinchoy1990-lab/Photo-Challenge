# Anime Pose Challenge — Ready for Render

This project is ready to deploy on Render so anyone can open it on their phone.

## Files included
- server.js (listens on process.env.PORT — required by Render)
- package.json (has "start": "node server.js")
- public/ (client page, admin page, Luffy reference image, MediaPipe model)

## Deploy to Render (simple steps)

1. Create a free GitHub account (if you don't have one) at https://github.com
2. Create a new public repository on GitHub and upload all the files in this folder.
3. Create a free Render account at https://render.com
4. In the Render Dashboard:
   - Click **New → Web Service**
   - Connect your GitHub account and select the repository you just created
   - Set these values:
     - Language: Node
     - Build Command: npm install
     - Start Command: node server.js
     - Instance Type: Free
   - Click **Create Web Service**
5. Wait a few minutes. Render will give you a public URL like:
   https://your-app-name.onrender.com

## Pages
- Players: https://your-app-name.onrender.com
- Admin: https://your-app-name.onrender.com/admin.html
- TV display: https://your-app-name.onrender.com/display

## Notes
- Free tier sleeps after 15 minutes of no activity. The next person who opens the link waits about 1 minute while it wakes up.
- Photos are temporary on the free plan (they disappear if the server restarts or sleeps).
- For the real event, upgrade the same service to the $7/month plan so it never sleeps.
