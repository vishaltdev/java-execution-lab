import java.util.*;
import java.util.stream.Collectors;

public class Trace {
    static void step(int line, Integer i, Integer j, Integer max, Set<Character> set, Integer result) {
        String contents = set == null ? "null" : set.stream().sorted()
            .map(c -> Integer.toString(c)).collect(Collectors.joining(",", "[", "]"));
        System.out.printf(Locale.ROOT, "[%d,%s,%s,%s,%s,%s]%n", line,i,j,max,contents,result);
    }
    static int solve(String s) {
        if (s.length() == 0) {
            step(1,null,null,null,null,null);
            step(2,null,null,null,null,0);
            return 0;
        }
        step(1,null,null,null,null,null);
        if (s.length() == 1) {
            step(4,null,null,null,null,null);
            step(5,null,null,null,null,1);
            return 1;
        }
        step(4,null,null,null,null,null);
        int i = 0;
        step(7,i,null,null,null,null);
        int j = 0;
        step(8,i,j,null,null,null);
        int maxLength = 1;
        step(9,i,j,maxLength,null,null);
        HashSet<Character> unique = new HashSet<>();
        step(10,i,j,maxLength,unique,null);
        while (true) {
            boolean more = j < s.length();
            step(11,i,j,maxLength,unique,null);
            if (!more) break;
            boolean duplicate = unique.contains(s.charAt(j));
            step(12,i,j,maxLength,unique,null);
            if (duplicate) {
                while (true) {
                    boolean stillDuplicate = unique.contains(s.charAt(j));
                    step(13,i,j,maxLength,unique,null);
                    if (!stillDuplicate) break;
                    unique.remove(s.charAt(i));
                    step(14,i,j,maxLength,unique,null);
                    i++;
                    step(15,i,j,maxLength,unique,null);
                }
            }
            unique.add(s.charAt(j));
            step(18,i,j,maxLength,unique,null);
            maxLength = Math.max(maxLength, j-i+1);
            step(19,i,j,maxLength,unique,null);
            j++;
            step(20,i,j,maxLength,unique,null);
        }
        step(22,i,j,maxLength,unique,maxLength);
        return maxLength;
    }

    public static void main(String[] args) {
        StringBuilder input = new StringBuilder();
        for (String unit : args) input.append((char) Integer.parseInt(unit));
        solve(input.toString());
    }
}
