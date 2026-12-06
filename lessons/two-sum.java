import java.util.HashMap;
import java.util.Map;

public class Main {
    static int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> indexOf = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            if (indexOf.containsKey(need)) {
                return new int[]{indexOf.get(need), i};
            }
            indexOf.put(nums[i], i);
        }
        return new int[0];
    }

    public static void main(String[] args) {
        int[] nums = {3, 8, 11, 5, 7};
        int[] pair = twoSum(nums, 12);
        System.out.println(pair[0] + ", " + pair[1]);
    }
}
