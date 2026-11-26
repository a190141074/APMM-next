//! 静态清单与派生会话缓存的代次边界，清除后不接收旧读取任务回填。
use std::sync::Arc;

pub(super) struct PreviewCache<T> {
    generation: u64,
    entries: Vec<Arc<T>>,
    capacity: usize,
}
impl<T> PreviewCache<T> {
    pub(super) fn new(capacity: usize) -> Self {
        Self {
            generation: 0,
            entries: vec![],
            capacity,
        }
    }
    pub(super) fn generation(&self) -> u64 {
        self.generation
    }
    pub(super) fn get(&self, matches: impl Fn(&T) -> bool) -> Option<Arc<T>> {
        self.entries.iter().find(|value| matches(value)).cloned()
    }
    pub(super) fn insert(
        &mut self,
        generation: u64,
        value: Arc<T>,
        matches: impl Fn(&T) -> bool,
    ) -> Result<(), String> {
        if generation != self.generation {
            return Err("预览缓存已清除或重新加载，请重试".into());
        }
        self.entries.retain(|value| !matches(value));
        self.entries.push(value);
        if self.entries.len() > self.capacity {
            self.entries.remove(0);
        }
        Ok(())
    }
    pub(super) fn clear(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.entries.clear();
    }
}

#[cfg(test)]
#[path = "../../../test/rust/ui_preview_plugin/cache/tests.rs"]
mod tests;
