package main

import (
	"bufio"
	"context"
	"fmt"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"ankaa-functions/internal/config"
	"ankaa-functions/internal/model"
	"ankaa-functions/internal/pgclient"
	"ankaa-functions/internal/r2"
)

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}

type uploadJob struct {
	localPath string
	key       string
}

func main() {
	loadDotEnv(".env")
	cfg := config.Load()

	r2c := r2.New(cfg.R2Endpoint, cfg.R2Bucket, cfg.R2AccessKeyID, cfg.R2SecretKey, cfg.R2PublicURL)
	if !r2c.Ready() {
		log.Fatal("R2 is not configured in .env")
	}
	pg := pgclient.New(cfg.PGDataAPIURL, cfg.PGSecretKey)
	if !pg.Ready() {
		log.Fatal("PG is not configured in .env")
	}

	folders := []string{"friends", "movies", "games"}
	var jobs []uploadJob
	uploaded := make(map[string]string) // "/friends/ps.jpeg" -> publicURL
	var mu sync.Mutex

	for _, folder := range folders {
		dir := filepath.Join("public", folder)
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			ext := strings.ToLower(filepath.Ext(e.Name()))
			switch ext {
			case ".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".svg":
				jobs = append(jobs, uploadJob{
					localPath: filepath.Join(dir, e.Name()),
					key:       folder + "/" + e.Name(),
				})
			}
		}
	}

	fmt.Printf("准备上传 %d 个静态图片到 Cloudflare R2...\n", len(jobs))

	ch := make(chan uploadJob, len(jobs))
	for _, j := range jobs {
		ch <- j
	}
	close(ch)

	var wg sync.WaitGroup
	var errCount int
	for w := 0; w < 8; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx := context.Background()
			for job := range ch {
				data, err := os.ReadFile(job.localPath)
				if err != nil {
					log.Printf("read %s: %v", job.localPath, err)
					mu.Lock()
					errCount++
					mu.Unlock()
					continue
				}
				ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(job.localPath)))
				if ct == "" {
					ct = http.DetectContentType(data)
				}
				pubURL, err := r2c.Upload(ctx, job.key, ct, data)
				if err != nil {
					log.Printf("upload %s: %v", job.key, err)
					mu.Lock()
					errCount++
					mu.Unlock()
					continue
				}
				mu.Lock()
				uploaded["/"+job.key] = pubURL
				mu.Unlock()
			}
		}()
	}
	wg.Wait()

	fmt.Printf("R2 上传完成：成功 %d 个，失败 %d 个。\n", len(uploaded), errCount)
	if errCount > 0 {
		os.Exit(1)
	}

	ctx := context.Background()

	// 1. Update friends.avatar
	var friends []model.Friend
	fq := url.Values{"select": {"*"}}
	if err := pg.Select(ctx, "friends", fq, &friends); err != nil {
		log.Fatalf("select friends: %v", err)
	}
	fUpdated := 0
	for _, f := range friends {
		if newURL, ok := uploaded[f.Avatar]; ok {
			q := url.Values{"id": {fmt.Sprintf("eq.%d", f.ID)}}
			if err := pg.Update(ctx, "friends", q, map[string]string{"avatar": newURL}, nil); err != nil {
				log.Printf("update friend %d: %v", f.ID, err)
			} else {
				fUpdated++
			}
		}
	}

	// 2. Update movies.poster
	var movies []model.Movie
	mq := url.Values{"select": {"*"}}
	if err := pg.Select(ctx, "movies", mq, &movies); err != nil {
		log.Fatalf("select movies: %v", err)
	}
	mUpdated := 0
	for _, m := range movies {
		if newURL, ok := uploaded[m.Poster]; ok {
			q := url.Values{"id": {fmt.Sprintf("eq.%d", m.ID)}}
			if err := pg.Update(ctx, "movies", q, map[string]string{"poster": newURL}, nil); err != nil {
				log.Printf("update movie %d: %v", m.ID, err)
			} else {
				mUpdated++
			}
		}
	}

	// 3. Update legacy games.cover
	var games []struct {
		ID    int64  `json:"id"`
		AppID int64  `json:"appid"`
		Cover string `json:"cover"`
	}
	gq := url.Values{"select": {"*"}}
	if err := pg.Select(ctx, "games", gq, &games); err != nil {
		log.Fatalf("select games: %v", err)
	}
	gUpdated := 0
	for _, g := range games {
		keyPath := g.Cover
		if keyPath == "" {
			keyPath = fmt.Sprintf("/games/%d.jpg", g.AppID)
		}
		if newURL, ok := uploaded[keyPath]; ok {
			q := url.Values{"id": {fmt.Sprintf("eq.%d", g.ID)}}
			if err := pg.Update(ctx, "games", q, map[string]string{"cover": newURL}, nil); err != nil {
				log.Printf("update game %d: %v", g.ID, err)
			} else {
				gUpdated++
			}
		}
	}

	fmt.Printf("数据库路径已更新：友链头像 %d 条，观影海报 %d 条，游戏封面 %d 条。\n", fUpdated, mUpdated, gUpdated)
}
