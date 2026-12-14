package cache

import (
	"sync"
	"time"
)

type Entry struct {
	Body        []byte
	ContentType string
	ExpiresAt   time.Time
}

type Store struct {
	mu      sync.RWMutex
	items   map[string]Entry
	maxSize int
}

func New(maxSize int) *Store {
	if maxSize <= 0 {
		maxSize = 256
	}
	return &Store{
		items:   make(map[string]Entry),
		maxSize: maxSize,
	}
}

func (s *Store) Get(key string) (Entry, bool) {
	s.mu.RLock()
	e, ok := s.items[key]
	s.mu.RUnlock()
	if !ok || time.Now().After(e.ExpiresAt) {
		return Entry{}, false
	}
	return e, true
}

func (s *Store) Set(key string, body []byte, contentType string, ttl time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.items) >= s.maxSize {
		now := time.Now()
		for k, v := range s.items {
			if now.After(v.ExpiresAt) {
				delete(s.items, k)
			}
		}
		if len(s.items) >= s.maxSize {
			s.items = make(map[string]Entry)
		}
	}
	cp := make([]byte, len(body))
	copy(cp, body)
	s.items[key] = Entry{
		Body:        cp,
		ContentType: contentType,
		ExpiresAt:   time.Now().Add(ttl),
	}
}

func (s *Store) Clear() {
	s.mu.Lock()
	s.items = make(map[string]Entry)
	s.mu.Unlock()
}
