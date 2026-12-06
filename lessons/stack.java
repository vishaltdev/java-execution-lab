import java.util.ArrayDeque;
import java.util.Deque;

public class Main {
    static boolean isValid(String s) {
        Deque<Character> stack = new ArrayDeque<>();
        for (char c : s.toCharArray()) {
            if (c == '(' || c == '[' || c == '{') {
                stack.push(c);
            } else {
                if (stack.isEmpty()) {
                    return false;
                }
                char open = stack.pop();
                boolean matches = (c == ')' && open == '(') || (c == ']' && open == '[') || (c == '}' && open == '{');
                if (!matches) {
                    return false;
                }
            }
        }
        return stack.isEmpty();
    }

    public static void main(String[] args) {
        boolean good = isValid("{[()]}");
        boolean bad = isValid("([)]");
        System.out.println(good + " " + bad);
    }
}
