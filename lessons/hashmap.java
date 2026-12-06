import java.util.HashMap;
import java.util.Map;

public class Main {
    public static void main(String[] args) {
        Map<Integer, String> map = new HashMap<>();
        map.put(1, "one");
        map.put(17, "seventeen");
        map.put(33, "thirty-three");
        map.put(5, "five");
        String found = map.get(17);
        map.put(5, "FIVE");
        map.remove(1);
        for (int key = 100; key < 110; key++) {
            map.put(key, "v" + key);
        }
        System.out.println(found + " size=" + map.size());
    }
}
