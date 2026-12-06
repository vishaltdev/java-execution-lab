public class Main {
    static int[] twoSum(int[] nums, int target) {
        int left = 0;
        int right = nums.length - 1;
        while (left < right) {
            int sum = nums[left] + nums[right];
            if (sum == target) {
                return new int[]{left, right};
            }
            if (sum < target) {
                left++;
            } else {
                right--;
            }
        }
        return new int[]{-1, -1};
    }

    public static void main(String[] args) {
        int[] nums = {1, 3, 4, 6, 8, 11};
        int[] pair = twoSum(nums, 10);
        System.out.println(pair[0] + ", " + pair[1]);
    }
}
