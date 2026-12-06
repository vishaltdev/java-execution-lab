import java.util.HashMap;
import java.util.Map;

public class Main {
    static int longest(String input) {
        char[] s = input.toCharArray();
        Map<Character, Integer> lastSeen = new HashMap<>();
        int best = 0;
        int left = 0;
        for (int right = 0; right < s.length; right++) {
            char c = s[right];
            if (lastSeen.containsKey(c) && lastSeen.get(c) >= left) {
                left = lastSeen.get(c) + 1;
            }
            lastSeen.put(c, right);
            best = Math.max(best, right - left + 1);
        }
        return best;
    }

    public static void main(String[] args) {
        int answer = longest("abcabcbb");
        System.out.println("longest = " + answer);
    }
}
