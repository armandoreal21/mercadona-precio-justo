npm run build
firebase deploy --only hosting


yt-dlp --flat-playlist --print "https://www.youtube.com/watch?v=%(id)s" "https://youtube.com/playlist?list=PLAciPHROzKC7RY0Ca5hzbgIYd3x6Mc7jx" | Out-File -FilePath .\enlaces.txt -Encoding utf8
