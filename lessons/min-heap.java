import java.util.Arrays;

public class Main {
    static int[] heap = new int[8];
    static int size = 0;

    static void push(int value) {
        heap[size] = value;
        int child = size++;
        while (child > 0) {
            int parent = (child - 1) / 2;
            if (heap[parent] <= heap[child]) {
                break;
            }
            swap(child, parent);
            child = parent;
        }
    }

    static int pop() {
        int top = heap[0];
        heap[0] = heap[--size];
        heap[size] = 0;
        int parent = 0;
        while (true) {
            int left = 2 * parent + 1;
            int right = left + 1;
            int smallest = parent;
            if (left < size && heap[left] < heap[smallest]) {
                smallest = left;
            }
            if (right < size && heap[right] < heap[smallest]) {
                smallest = right;
            }
            if (smallest == parent) {
                break;
            }
            swap(parent, smallest);
            parent = smallest;
        }
        return top;
    }

    static void swap(int a, int b) {
        int t = heap[a];
        heap[a] = heap[b];
        heap[b] = t;
    }

    public static void main(String[] args) {
        int[] input = {5, 3, 8, 1, 9, 2};
        for (int value : input) {
            push(value);
        }
        int smallest = pop();
        int next = pop();
        System.out.println(smallest + " " + next + " " + Arrays.toString(heap));
    }
}
