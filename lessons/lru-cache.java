import java.util.LinkedHashMap;
import java.util.Map;

public class Main {
    static class LRUCache extends LinkedHashMap<Integer, String> {
        private final int capacity;

        LRUCache(int capacity) {
            super(16, 0.75f, true);
            this.capacity = capacity;
        }

        @Override
        protected boolean removeEldestEntry(Map.Entry<Integer, String> eldest) {
            return size() > capacity;
        }
    }

    public static void main(String[] args) {
        LRUCache cache = new LRUCache(3);
        cache.put(1, "a");
        cache.put(2, "b");
        cache.put(3, "c");
        String hit = cache.get(1);
        cache.put(4, "d");
        boolean evicted = !cache.containsKey(2);
        System.out.println(hit + " evicted2=" + evicted + " " + cache.keySet());
    }
}
