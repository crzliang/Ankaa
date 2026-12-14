package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"ankaa-functions/internal/config"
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

func extractPermalinkAndBody(raw, fallbackSlug string) (string, string) {
	if !strings.HasPrefix(raw, "---") {
		return "/archives/" + fallbackSlug + "/", strings.TrimSpace(raw)
	}
	rest := raw[3:]
	rest = strings.TrimPrefix(rest, "\r\n")
	rest = strings.TrimPrefix(rest, "\n")
	idx := strings.Index(rest, "\n---")
	if idx < 0 {
		return "/archives/" + fallbackSlug + "/", strings.TrimSpace(raw)
	}
	fm := rest[:idx]
	body := rest[idx+4:]
	body = strings.TrimPrefix(body, "\r\n")
	body = strings.TrimPrefix(body, "\n")

	permalink := ""
	for _, line := range strings.Split(fm, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "permalink:") {
			v := strings.TrimSpace(strings.TrimPrefix(line, "permalink:"))
			v = strings.Trim(v, `"'`)
			permalink = v
			break
		}
	}
	if permalink == "" {
		permalink = "/archives/" + fallbackSlug + "/"
	}
	if !strings.HasPrefix(permalink, "/") {
		permalink = "/" + permalink
	}
	if !strings.HasSuffix(permalink, "/") {
		permalink += "/"
	}
	return permalink, strings.TrimSpace(body)
}

var mdImgRe = regexp.MustCompile(`!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)`)
var htmlImgRe = regexp.MustCompile(`(<img\b[^>]*\bsrc=["'])([^"']+)(["'])`)

func isRelativePath(p string) bool {
	p = strings.TrimSpace(p)
	if p == "" {
		return false
	}
	lower := strings.ToLower(p)
	return !strings.HasPrefix(lower, "http://") &&
		!strings.HasPrefix(lower, "https://") &&
		!strings.HasPrefix(lower, "data:") &&
		!strings.HasPrefix(lower, "/")
}

type uploadItem struct {
	absPath string
	r2Key   string
}

type postTask struct {
	mdPath    string
	permalink string
	body      string
}

func main() {
	loadDotEnv(".env")
	cfg := config.Load()

	asterPostsDir := os.Getenv("ASTER_POSTS_DIR")
	if asterPostsDir == "" {
		asterPostsDir = "/Users/liang/Workspace/Aster/src/content/posts"
	}

	r2c := r2.New(cfg.R2Endpoint, cfg.R2Bucket, cfg.R2AccessKeyID, cfg.R2SecretKey, cfg.R2PublicURL)
	if !r2c.Ready() {
		log.Fatal("R2 not configured")
	}
	pg := pgclient.New(cfg.PGDataAPIURL, cfg.PGSecretKey)
	if !pg.Ready() {
		log.Fatal("PG not configured")
	}

	var tasks []postTask
	uploadMap := make(map[string]uploadItem) // absPath -> uploadItem

	err := filepath.WalkDir(asterPostsDir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(d.Name(), ".md") {
			return nil
		}
		rawBytes, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		slug := strings.TrimSuffix(d.Name(), ".md")
		permalink, body := extractPermalinkAndBody(string(rawBytes), slug)
		dir := filepath.Dir(path)

		collectRef := func(ref string) {
			if !isRelativePath(ref) {
				return
			}
			decoded, _ := url.PathUnescape(ref)
			if decoded == "" {
				decoded = ref
			}
			abs := filepath.Clean(filepath.Join(dir, decoded))
			if _, statErr := os.Stat(abs); statErr != nil {
				return
			}
			relFromPosts, err := filepath.Rel(asterPostsDir, abs)
			if err != nil {
				return
			}
			sum := sha256.Sum256([]byte(filepath.ToSlash(relFromPosts)))
			ext := strings.ToLower(filepath.Ext(abs))
			key := "posts/migrated/" + hex.EncodeToString(sum[:6]) + ext
			uploadMap[abs] = uploadItem{absPath: abs, r2Key: key}
		}

		for _, m := range mdImgRe.FindAllStringSubmatch(body, -1) {
			collectRef(m[2])
		}
		for _, m := range htmlImgRe.FindAllStringSubmatch(body, -1) {
			collectRef(m[2])
		}

		tasks = append(tasks, postTask{mdPath: path, permalink: permalink, body: body})
		return nil
	})
	if err != nil {
		log.Fatalf("walk posts: %v", err)
	}

	fmt.Printf("扫描到 %d 篇文章，发现 %d 张本地文章图片需要上传到 R2...\n", len(tasks), len(uploadMap))

	ch := make(chan uploadItem, len(uploadMap))
	for _, item := range uploadMap {
		ch <- item
	}
	close(ch)

	uploadedURLs := make(map[string]string) // absPath -> publicURL
	var mu sync.Mutex
	var errCount int
	var wg sync.WaitGroup

	for w := 0; w < 16; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx := context.Background()
			for item := range ch {
				data, err := os.ReadFile(item.absPath)
				if err != nil {
					log.Printf("read %s: %v", item.absPath, err)
					mu.Lock()
					errCount++
					mu.Unlock()
					continue
				}
				ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(item.absPath)))
				if ct == "" {
					ct = http.DetectContentType(data)
				}
				pubURL, err := r2c.Upload(ctx, item.r2Key, ct, data)
				if err != nil {
					log.Printf("upload %s: %v", item.r2Key, err)
					mu.Lock()
					errCount++
					mu.Unlock()
					continue
				}
				mu.Lock()
				uploadedURLs[item.absPath] = pubURL
				mu.Unlock()
			}
		}()
	}
	wg.Wait()

	fmt.Printf("文章图片上传完成：成功 %d 张，失败 %d 张。\n", len(uploadedURLs), errCount)
	if errCount > 0 {
		os.Exit(1)
	}

	ctx := context.Background()
	updatedPosts := 0
	replacedRefs := 0

	for _, t := range tasks {
		dir := filepath.Dir(t.mdPath)
		changed := false

		resolve := func(ref string) (string, bool) {
			if !isRelativePath(ref) {
				return ref, false
			}
			decoded, _ := url.PathUnescape(ref)
			if decoded == "" {
				decoded = ref
			}
			abs := filepath.Clean(filepath.Join(dir, decoded))
			if pubURL, ok := uploadedURLs[abs]; ok {
				changed = true
				replacedRefs++
				return pubURL, true
			}
			return ref, false
		}

		newBody := mdImgRe.ReplaceAllStringFunc(t.body, func(match string) string {
			sub := mdImgRe.FindStringSubmatch(match)
			if len(sub) < 3 {
				return match
			}
			if pubURL, ok := resolve(sub[2]); ok {
				if len(sub) > 3 && sub[3] != "" {
					return fmt.Sprintf(`![%s](%s "%s")`, sub[1], pubURL, sub[3])
				}
				return fmt.Sprintf("![%s](%s)", sub[1], pubURL)
			}
			return match
		})

		newBody = htmlImgRe.ReplaceAllStringFunc(newBody, func(match string) string {
			sub := htmlImgRe.FindStringSubmatch(match)
			if len(sub) < 4 {
				return match
			}
			if pubURL, ok := resolve(sub[2]); ok {
				return sub[1] + pubURL + sub[3]
			}
			return match
		})

		if !changed {
			continue
		}

		q := url.Values{"permalink": {"eq." + t.permalink}}
		if err := pg.Update(ctx, "posts", q, map[string]string{"content": newBody}, nil); err != nil {
			log.Printf("update post %s: %v", t.permalink, err)
		} else {
			updatedPosts++
		}
	}

	fmt.Printf("数据库文章正文已更新：%d 篇文章，共替换 %d 处图片链接。\n", updatedPosts, replacedRefs)
}
