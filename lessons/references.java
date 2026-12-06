public class Main {
    static class Box {
        int value;

        Box(int value) {
            this.value = value;
        }
    }

    static void change(Box box) {
        box.value = 99;
        box = new Box(-1);
        box.value = -2;
    }

    static void swap(int a, int b) {
        int temp = a;
        a = b;
        b = temp;
    }

    public static void main(String[] args) {
        Box original = new Box(1);
        Box alias = original;
        alias.value = 7;
        change(original);
        int x = 1;
        int y = 2;
        swap(x, y);
        int[] shared = {1, 2, 3};
        int[] same = shared;
        int[] copy = shared.clone();
        same[0] = 100;
        System.out.println(original.value + " " + x + " " + shared[0] + " " + copy[0]);
    }
}
