public class Main {
    public static void main(String[] args) {
        String word = "java";
        String upper = word.toUpperCase();
        String joined = "";
        for (int i = 0; i < 3; i++) {
            joined = joined + i;
        }
        StringBuilder sb = new StringBuilder();
        for (char c : word.toCharArray()) {
            sb.append(c).append('-');
        }
        sb.setLength(sb.length() - 1);
        String reversed = new StringBuilder(word).reverse().toString();
        boolean same = upper.equals("JAVA");
        System.out.println(upper + " " + joined + " " + sb + " " + reversed + " " + same);
    }
}
