use super::*;
#[test]
fn preview_cache_rejects_late_completion_after_clear_and_accepts_new_generation() {
    let mut cache = PreviewCache::new(2);
    let started = cache.generation();
    cache.clear();
    assert!(cache
        .insert(started, Arc::new("old"), |value| *value == "old")
        .is_err());
    assert!(cache.get(|value| *value == "old").is_none());
    let current = cache.generation();
    cache
        .insert(current, Arc::new("new"), |value| *value == "new")
        .unwrap();
    assert_eq!(*cache.get(|value| *value == "new").unwrap(), "new");
}
#[test]
fn preview_cache_preserves_existing_capacity_and_replacement_order() {
    let mut cache = PreviewCache::new(2);
    let generation = cache.generation();
    for value in ["a", "b", "a", "c"] {
        cache
            .insert(generation, Arc::new(value), |entry| *entry == value)
            .unwrap();
    }
    assert!(cache.get(|value| *value == "b").is_none());
    assert!(cache.get(|value| *value == "a").is_some());
    assert!(cache.get(|value| *value == "c").is_some());
}
