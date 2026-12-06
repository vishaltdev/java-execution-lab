public class Main {
    static class TrieNode {
        TrieNode[] children = new TrieNode[26];
        boolean end;
    }

    static void insert(TrieNode root, String word) {
        TrieNode node = root;
        for (char c : word.toCharArray()) {
            int i = c - 'a';
            if (node.children[i] == null) {
                node.children[i] = new TrieNode();
            }
            node = node.children[i];
        }
        node.end = true;
    }

    static boolean startsWith(TrieNode root, String prefix) {
        TrieNode node = root;
        for (char c : prefix.toCharArray()) {
            node = node.children[c - 'a'];
            if (node == null) {
                return false;
            }
        }
        return true;
    }

    public static void main(String[] args) {
        TrieNode root = new TrieNode();
        insert(root, "car");
        insert(root, "cat");
        insert(root, "cart");
        insert(root, "dog");
        boolean ca = startsWith(root, "ca");
        boolean cow = startsWith(root, "cow");
        System.out.println(ca + " " + cow);
    }
}
