import java.util.TreeMap;

public class Main {
    public static void main(String[] args) {
        TreeMap<Integer, String> map = new TreeMap<>();
        for (int key = 10; key <= 70; key += 10) {
            map.put(key, "v" + key);
        }
        Integer floor = map.floorKey(45);
        Integer ceiling = map.ceilingKey(45);
        int first = map.firstKey();
        int last = map.lastKey();
        map.remove(40);
        System.out.println(floor + " " + ceiling + " " + first + " " + last + " " + map.keySet());
    }
}
