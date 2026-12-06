import java.util.ArrayList;
import java.util.List;

public class Main {
    public static void main(String[] args) {
        List<Integer> list = new ArrayList<>();
        for (int i = 1; i <= 11; i++) {
            list.add(i * 10);
        }
        list.add(0, 5);
        list.remove(Integer.valueOf(50));
        int third = list.get(2);
        list.set(2, 99);
        boolean has = list.contains(110);
        System.out.println(list + " third=" + third + " has110=" + has);
    }
}
