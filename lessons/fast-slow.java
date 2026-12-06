public class Main {
    static class Node {
        int val;
        Node next;

        Node(int val) {
            this.val = val;
        }
    }

    static boolean hasCycle(Node head) {
        Node slow = head;
        Node fast = head;
        while (fast != null && fast.next != null) {
            slow = slow.next;
            fast = fast.next.next;
            if (slow == fast) {
                return true;
            }
        }
        return false;
    }

    public static void main(String[] args) {
        Node head = new Node(1);
        Node tail = head;
        Node entry = null;
        for (int v = 2; v <= 6; v++) {
            tail.next = new Node(v);
            tail = tail.next;
            if (v == 3) {
                entry = tail;
            }
        }
        tail.next = entry;
        boolean cycle = hasCycle(head);
        System.out.println("cycle = " + cycle);
    }
}
