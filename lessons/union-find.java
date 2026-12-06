public class Main {
    static int[] parent;
    static int[] rank;

    static int find(int x) {
        if (parent[x] != x) {
            parent[x] = find(parent[x]);
        }
        return parent[x];
    }

    static boolean union(int a, int b) {
        int rootA = find(a);
        int rootB = find(b);
        if (rootA == rootB) {
            return false;
        }
        if (rank[rootA] < rank[rootB]) {
            int t = rootA;
            rootA = rootB;
            rootB = t;
        }
        parent[rootB] = rootA;
        if (rank[rootA] == rank[rootB]) {
            rank[rootA]++;
        }
        return true;
    }

    public static void main(String[] args) {
        int n = 7;
        parent = new int[n];
        rank = new int[n];
        for (int i = 0; i < n; i++) {
            parent[i] = i;
        }
        int[][] edges = {{0, 1}, {1, 2}, {3, 4}, {5, 6}, {4, 6}, {2, 0}, {2, 6}};
        int components = n;
        for (int[] e : edges) {
            if (union(e[0], e[1])) {
                components--;
            }
        }
        System.out.println("components = " + components);
    }
}
