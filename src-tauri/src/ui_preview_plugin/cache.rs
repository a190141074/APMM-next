//! 静态清单与派生会话缓存的代次边界，清除后不接收旧读取任务回填。
use std::sync::Arc;

pub(super) struct PreviewCache<T> { generation: u64, entries: Vec<Arc<T>>, capacity: usize }
impl<T> PreviewCache<T> {
    pub(super) fn new(capacity: usize) -> Self { Self { generation: 0, entries: vec![], capacity } }
    pub(super) fn generation(&self) -> u64 { self.generation }
    pub(super) fn get(&self, matches: impl Fn(&T) -> bool) -> Option<Arc<T>> { self.entries.iter().find(|value| matches(value)).cloned() }
    pub(super) fn insert(&mut self, generation: u64, value: Arc<T>, matches: impl Fn(&T) -> bool) -> Result<(), String> {
        if generation != self.generation { return Err("预览缓存已清除或重新加载，请重试".into()); }
        self.entries.retain(|value| !matches(value));
        self.entries.push(value);
        if self.entries.len() > self.capacity { self.entries.remove(0); }
        Ok(())
    }
    pub(super) fn clear(&mut self) { self.generation = self.generation.wrapping_add(1); self.entries.clear(); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_cache_rejects_late_completion_after_clear_and_accepts_new_generation() {
        let mut cache = PreviewCache::new(2);
        let started = cache.generation();
        cache.clear();
        assert!(cache.insert(started, Arc::new("old"), |value| *value == "old").is_err());
        assert!(cache.get(|value| *value == "old").is_none());
        let current = cache.generation();
        cache.insert(current, Arc::new("new"), |value| *value == "new").unwrap();
        assert_eq!(*cache.get(|value| *value == "new").unwrap(), "new");
    }
    #[test]
    fn preview_cache_preserves_existing_capacity_and_replacement_order() {
        let mut cache = PreviewCache::new(2);
        let generation = cache.generation();
        for value in ["a", "b", "a", "c"] { cache.insert(generation, Arc::new(value), |entry| *entry == value).unwrap(); }
        assert!(cache.get(|value| *value == "b").is_none());
        assert!(cache.get(|value| *value == "a").is_some());
        assert!(cache.get(|value| *value == "c").is_some());
    }
}
