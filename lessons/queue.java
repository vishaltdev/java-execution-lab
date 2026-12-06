import java.util.ArrayDeque;
import java.util.Deque;

public class Main {
    public static void main(String[] args) {
        Deque<Integer> queue = new ArrayDeque<>(4);
        queue.offer(10);
        queue.offer(20);
        queue.offer(30);
        int first = queue.poll();
        int second = queue.poll();
        queue.offer(40);
        queue.offer(50);
        queue.offer(60);
        queue.offer(70);
        int front = queue.peek();
        queue.offerFirst(5);
        int back = queue.pollLast();
        System.out.println(first + " " + second + " " + front + " " + back + " " + queue);
    }
}
