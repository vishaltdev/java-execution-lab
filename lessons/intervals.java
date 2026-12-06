import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class Main {
    static int[][] merge(int[][] intervals) {
        Arrays.sort(intervals, (x, y) -> Integer.compare(x[0], y[0]));
        List<int[]> merged = new ArrayList<>();
        for (int[] current : intervals) {
            if (merged.isEmpty() || merged.get(merged.size() - 1)[1] < current[0]) {
                merged.add(current);
            } else {
                int[] last = merged.get(merged.size() - 1);
                last[1] = Math.max(last[1], current[1]);
            }
        }
        return merged.toArray(new int[0][]);
    }

    public static void main(String[] args) {
        int[][] intervals = {{8, 10}, {1, 3}, {15, 18}, {2, 6}};
        int[][] result = merge(intervals);
        System.out.println(Arrays.deepToString(result));
    }
}
