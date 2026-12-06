import java.util.ArrayList;
import java.util.List;

public class Main {
    static class TreeNode {
        int val;
        TreeNode left;
        TreeNode right;

        TreeNode(int val) {
            this.val = val;
        }
    }

    static TreeNode insert(TreeNode root, int val) {
        if (root == null) {
            return new TreeNode(val);
        }
        if (val < root.val) {
            root.left = insert(root.left, val);
        } else {
            root.right = insert(root.right, val);
        }
        return root;
    }

    static boolean contains(TreeNode root, int val) {
        TreeNode node = root;
        while (node != null) {
            if (val == node.val) {
                return true;
            }
            node = val < node.val ? node.left : node.right;
        }
        return false;
    }

    static void inorder(TreeNode node, List<Integer> out) {
        if (node == null) {
            return;
        }
        inorder(node.left, out);
        out.add(node.val);
        inorder(node.right, out);
    }

    public static void main(String[] args) {
        int[] keys = {50, 30, 70, 20, 40, 60, 80};
        TreeNode root = null;
        for (int key : keys) {
            root = insert(root, key);
        }
        boolean found = contains(root, 60);
        List<Integer> sorted = new ArrayList<>();
        inorder(root, sorted);
        System.out.println(found + " " + sorted);
    }
}
