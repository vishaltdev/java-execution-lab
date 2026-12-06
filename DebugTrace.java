import com.sun.jdi.*;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;

import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * Records a line-by-line trace of Main.main through the Java Debug Interface.
 *
 * Each output line is one JSON event:
 *   {"line", "method", "depth", "stack":[frame], "statics":{}, "heap":[object], "ret":[{method,value}]}
 *   {"stdout": text} / {"stderr": text} / {"notice": text}
 *
 * Values are either a display string (primitives, null, strings, boxed numbers)
 * or {"ref": id, "type": name}. Heap objects carry a "kind" so the viewer can draw
 * them as the data structure they are: array, object, list, deque, heap, map, set,
 * tree (red-black TreeMap) or text (StringBuilder).
 */
public class DebugTrace {
    static final String[] EXCLUDE = {"java.*", "javax.*", "jdk.*", "sun.*", "com.sun.*"};
    static final int MAX_STEPS = 2500, MAX_OBJECTS = 180, MAX_ELEMS = 64, MAX_FRAMES = 24, MAX_FIELDS = 16;
    static final PrintStream OUT = new PrintStream(new FileOutputStream(FileDescriptor.out), true, StandardCharsets.UTF_8);
    static VirtualMachine vm;
    static final List<String> returns = new ArrayList<>();

    public static void main(String[] args) throws Exception {
        var connector = Bootstrap.virtualMachineManager().defaultConnector();
        var config = connector.defaultArguments();
        config.get("main").setValue("Main");
        config.get("options").setValue("-Xmx128m -cp \"" + args[0] + "\"");
        vm = connector.launch(config);
        Process child = vm.process();
        Runtime.getRuntime().addShutdownHook(new Thread(child::destroyForcibly));
        Thread stdout = Thread.startVirtualThread(() -> drain(child.getInputStream(), "stdout"));
        Thread stderr = Thread.startVirtualThread(() -> drain(child.getErrorStream(), "stderr"));
        var requests = vm.eventRequestManager();
        var entry = requests.createMethodEntryRequest();
        entry.addClassFilter("Main");
        entry.enable();
        int count = 0;
        try {
            while (count < MAX_STEPS) {
                EventSet batch = vm.eventQueue().remove();
                for (Event event : batch) {
                    if (event instanceof VMDisconnectEvent) return;
                    if (event instanceof MethodEntryEvent entered && entered.method().name().equals("main")
                            && entered.location().declaringType().name().equals("Main")) {
                        entry.disable();
                        var step = requests.createStepRequest(entered.thread(), StepRequest.STEP_LINE, StepRequest.STEP_INTO);
                        var exit = requests.createMethodExitRequest();
                        for (String filter : EXCLUDE) {
                            step.addClassExclusionFilter(filter);
                            exit.addClassExclusionFilter(filter);
                        }
                        exit.addThreadFilter(entered.thread());
                        step.enable();
                        if (vm.canGetMethodReturnValues()) exit.enable();
                        snapshot(entered);
                        count++;
                    } else if (event instanceof MethodExitEvent exited) {
                        returns.add("{\"method\":" + quote(method(exited.location())) +
                            ",\"value\":" + quote(brief(exited.returnValue())) + "}");
                    } else if (event instanceof StepEvent step) {
                        snapshot(step);
                        count++;
                    }
                }
                batch.resume();
            }
            emit("{\"notice\":\"Stopped after " + MAX_STEPS + " steps.\"}");
        } catch (VMDisconnectedException ignored) {
        } finally {
            child.destroyForcibly();
            stdout.join(500);
            stderr.join(500);
        }
    }

    static synchronized void emit(String line) {
        OUT.println(line);
    }

    static void drain(java.io.InputStream stream, String name) {
        try (var reader = new java.io.InputStreamReader(stream, StandardCharsets.UTF_8)) {
            char[] buffer = new char[1024];
            int total = 0, read;
            while ((read = reader.read(buffer)) != -1) {
                int size = Math.min(read, 20000 - total);
                if (size > 0) {
                    emit("{\"" + name + "\":" + quote(new String(buffer, 0, size)) + "}");
                    total += size;
                }
            }
        } catch (java.io.IOException ignored) {}
    }

    // ---------------------------------------------------------------- snapshot

    static boolean isLibrary(String type) {
        return type.startsWith("java.") || type.startsWith("javax.") || type.startsWith("jdk.") ||
            type.startsWith("sun.") || type.startsWith("com.sun.");
    }

    static void snapshot(LocatableEvent event) throws Exception {
        Heap heap = new Heap();
        ThreadReference thread = event.thread();
        List<StackFrame> frames = thread.frames();
        int depth = 0;
        for (StackFrame frame : frames) if (!isLibrary(frame.location().declaringType().name())) depth++;
        var stack = new ArrayList<String>();
        for (StackFrame frame : frames.subList(0, Math.min(MAX_FRAMES, frames.size()))) {
            Location location = frame.location();
            boolean library = isLibrary(location.declaringType().name());
            var locals = new ArrayList<String>();
            var argNames = new ArrayList<String>();
            if (!library) {
                if (frame.thisObject() != null) locals.add(quote("this") + ":" + heap.value(frame.thisObject()));
                try {
                    for (LocalVariable variable : frame.visibleVariables()) {
                        locals.add(quote(variable.name()) + ":" + heap.value(frame.getValue(variable)));
                        if (variable.isArgument()) argNames.add(quote(variable.name()));
                    }
                } catch (AbsentInformationException ignored) {}
            }
            stack.add("{\"method\":" + quote(method(location)) + ",\"line\":" + location.lineNumber() +
                (library ? ",\"lib\":true" : "") +
                ",\"args\":[" + String.join(",", argNames) + "],\"locals\":{" + String.join(",", locals) + "}}");
        }
        var statics = new ArrayList<String>();
        for (ReferenceType type : vm.classesByName("Main")) {
            if (!type.isInitialized()) continue;
            for (Field field : type.fields()) {
                if (!field.isStatic() || field.isSynthetic() || field.name().startsWith("$")) continue;
                statics.add(quote(field.name()) + ":" + heap.value(type.getValue(field)));
            }
        }
        heap.expandAll();
        String ret = String.join(",", returns);
        returns.clear();
        emit("{\"line\":" + event.location().lineNumber() +
            ",\"method\":" + quote(method(event.location())) +
            ",\"depth\":" + depth +
            ",\"stack\":[" + String.join(",", stack) + "]" +
            ",\"statics\":{" + String.join(",", statics) + "}" +
            ",\"heap\":[" + String.join(",", heap.json.values()) + "]" +
            (ret.isEmpty() ? "" : ",\"ret\":[" + ret + "]") + "}");
    }

    static String method(Location location) {
        return location.declaringType().name() + "." + location.method().name();
    }

    /** Short display text for return values. */
    static String brief(Value value) {
        if (value == null) return "null";
        if (value instanceof VoidValue) return "void";
        String inline = inline(value);
        if (inline != null) return inline;
        ObjectReference object = (ObjectReference) value;
        String type = simple(object.referenceType().name());
        if (object instanceof ArrayReference array) {
            if (array.length() <= 12) {
                var parts = new ArrayList<String>();
                for (Value element : array.getValues()) {
                    String text = inline(element);
                    parts.add(text != null ? text : "#" + ((ObjectReference) element).uniqueID());
                }
                return "[" + String.join(", ", parts) + "]";
            }
            return type + " #" + object.uniqueID();
        }
        return type + " #" + object.uniqueID();
    }

    static String simple(String type) {
        int dot = type.lastIndexOf('.');
        return type.substring(dot + 1).replace('$', '.');
    }

    static boolean boxed(String type) {
        return switch (type) {
            case "java.lang.Integer", "java.lang.Long", "java.lang.Short", "java.lang.Byte",
                 "java.lang.Character", "java.lang.Boolean", "java.lang.Double", "java.lang.Float" -> true;
            default -> false;
        };
    }

    /** Display text for values drawn inline, or null for objects that live on the heap view. */
    static String inline(Value value) {
        if (value == null) return "null";
        if (value instanceof CharValue c) return "'" + c.value() + "'";
        if (value instanceof PrimitiveValue) return value.toString();
        if (value instanceof StringReference string) return quote(string.value());
        ObjectReference object = (ObjectReference) value;
        String type = object.referenceType().name();
        if (boxed(type)) return inline(field(object, "value"));
        return null;
    }

    static Value field(ObjectReference object, String name) {
        Field field = object.referenceType().fieldByName(name);
        return field == null ? null : object.getValue(field);
    }

    static int intField(ObjectReference object, String name) {
        Value value = field(object, name);
        return value instanceof PrimitiveValue primitive ? primitive.intValue() : 0;
    }

    // ---------------------------------------------------------------- heap

    static class Heap {
        final LinkedHashMap<Long, String> json = new LinkedHashMap<>();
        final ArrayDeque<ObjectReference> pending = new ArrayDeque<>();

        String value(Value value) {
            String text = inline(value);
            if (text != null) return quote(text);
            ObjectReference object = (ObjectReference) value;
            long id = object.uniqueID();
            if (!json.containsKey(id)) {
                json.put(id, null);
                pending.add(object);
            }
            return "{\"ref\":" + id + ",\"type\":" + quote(object.referenceType().name()) + "}";
        }

        void expandAll() {
            int expanded = 0;
            while (!pending.isEmpty()) {
                ObjectReference object = pending.poll();
                long id = object.uniqueID();
                String type = object.referenceType().name();
                String head = "{\"id\":" + id + ",\"type\":" + quote(type);
                if (expanded++ >= MAX_OBJECTS) {
                    json.put(id, head + ",\"kind\":\"object\",\"length\":-1,\"expanded\":false,\"slots\":[]}");
                    continue;
                }
                String body;
                try {
                    body = describe(object, type);
                } catch (RuntimeException failure) {
                    body = ",\"kind\":\"object\",\"length\":-1,\"expanded\":false,\"slots\":[]";
                }
                json.put(id, head + body + "}");
            }
        }

        String values(List<? extends Value> list) {
            var parts = new ArrayList<String>();
            for (Value item : list) parts.add(value(item));
            return "[" + String.join(",", parts) + "]";
        }

        List<Value> arrayRange(Value array, int from, int to) {
            if (!(array instanceof ArrayReference ref) || to <= from) return List.of();
            to = Math.min(to, Math.min(ref.length(), from + MAX_ELEMS));
            return new ArrayList<>(ref.getValues(from, to - from));
        }

        String describe(ObjectReference object, String type) {
            if (object instanceof ArrayReference array) {
                int length = array.length();
                var slots = new ArrayList<String>();
                List<Value> elements = array.getValues(0, Math.min(MAX_ELEMS, length));
                for (int i = 0; i < elements.size(); i++) slots.add(slot(Integer.toString(i), value(elements.get(i))));
                return ",\"kind\":\"array\",\"length\":" + length + ",\"expanded\":true,\"slots\":[" + String.join(",", slots) + "]";
            }
            switch (knownBase(object)) {
                case "java.util.ArrayList": {
                    Value data = field(object, "elementData");
                    int size = intField(object, "size");
                    int capacity = data instanceof ArrayReference a ? a.length() : 0;
                    return list("ArrayList", arrayRange(data, 0, size), size, capacity);
                }
                case "java.util.Vector", "java.util.Stack": {
                    Value data = field(object, "elementData");
                    int size = intField(object, "elementCount");
                    int capacity = data instanceof ArrayReference a ? a.length() : 0;
                    return list(simple(type), arrayRange(data, 0, size), size, capacity);
                }
                case "java.util.Arrays$ArrayList": {
                    Value data = field(object, "a");
                    int size = data instanceof ArrayReference a ? a.length() : 0;
                    return list("Arrays.asList", arrayRange(data, 0, size), size, size);
                }
                case "java.util.ImmutableCollections$ListN": {
                    Value data = field(object, "elements");
                    int size = data instanceof ArrayReference a ? a.length() : 0;
                    return list("List.of", arrayRange(data, 0, size), size, size);
                }
                case "java.util.ImmutableCollections$List12": {
                    var items = new ArrayList<Value>();
                    items.add(field(object, "e0"));
                    Value second = field(object, "e1");
                    if (second instanceof ObjectReference) items.add(second);
                    return list("List.of", items, items.size(), items.size());
                }
                case "java.util.LinkedList": {
                    var items = new ArrayList<Value>();
                    Value node = field(object, "first");
                    while (node instanceof ObjectReference n && items.size() < MAX_ELEMS) {
                        items.add(field(n, "item"));
                        node = field(n, "next");
                    }
                    int size = intField(object, "size");
                    return ",\"kind\":\"list\",\"impl\":\"LinkedList\",\"linked\":true,\"size\":" + size +
                        ",\"items\":" + values(items);
                }
                case "java.util.ArrayDeque": {
                    Value data = field(object, "elements");
                    int head = intField(object, "head"), tail = intField(object, "tail");
                    var items = new ArrayList<Value>();
                    var raw = new ArrayList<String>();
                    int capacity = 0;
                    if (data instanceof ArrayReference ring) {
                        capacity = ring.length();
                        List<Value> all = ring.getValues();
                        for (int i = head; i != tail && items.size() < MAX_ELEMS; i = (i + 1) % capacity) items.add(all.get(i));
                        for (int i = 0; i < Math.min(capacity, MAX_ELEMS); i++) raw.add(value(all.get(i)));
                    }
                    return ",\"kind\":\"deque\",\"impl\":\"ArrayDeque\",\"size\":" + items.size() + ",\"capacity\":" + capacity +
                        ",\"head\":" + head + ",\"tail\":" + tail + ",\"items\":" + values(items) +
                        ",\"ring\":[" + String.join(",", raw) + "]";
                }
                case "java.util.PriorityQueue", "java.util.concurrent.PriorityBlockingQueue": {
                    Value data = field(object, "queue");
                    int size = intField(object, "size");
                    int capacity = data instanceof ArrayReference a ? a.length() : 0;
                    boolean comparator = field(object, "comparator") instanceof ObjectReference;
                    return ",\"kind\":\"heap\",\"impl\":\"PriorityQueue\",\"size\":" + size + ",\"capacity\":" + capacity +
                        ",\"comparator\":" + comparator + ",\"items\":" + values(arrayRange(data, 0, size));
                }
                case "java.util.HashMap", "java.util.LinkedHashMap":
                    return map(object, type, false);
                case "java.util.HashSet", "java.util.LinkedHashSet": {
                    Value inner = field(object, "map");
                    if (inner instanceof ObjectReference m) return map(m, type, true);
                    break;
                }
                case "java.util.TreeMap":
                    return tree(object, "TreeMap", false);
                case "java.util.TreeSet": {
                    Value inner = field(object, "m");
                    if (inner instanceof ObjectReference m && m.referenceType().name().equals("java.util.TreeMap"))
                        return tree(m, "TreeSet", true);
                    break;
                }
                case "java.lang.StringBuilder", "java.lang.StringBuffer":
                    return text(object, type);
                default:
                    break;
            }
            var slots = new ArrayList<String>();
            if (object.referenceType() instanceof ClassType) {
                int fields = 0;
                for (Field field : object.referenceType().allFields()) {
                    if (field.isStatic() || field.isSynthetic()) continue;
                    if (fields++ >= MAX_FIELDS) break;
                    slots.add(slot(field.name(), value(object.getValue(field))));
                }
            }
            return ",\"kind\":\"object\",\"length\":-1,\"expanded\":true,\"slots\":[" + String.join(",", slots) + "]";
        }

        static final Set<String> KNOWN = Set.of("java.util.ArrayList", "java.util.Vector", "java.util.Stack",
            "java.util.LinkedList", "java.util.ArrayDeque", "java.util.PriorityQueue", "java.util.HashMap",
            "java.util.LinkedHashMap", "java.util.HashSet", "java.util.LinkedHashSet", "java.util.TreeMap",
            "java.util.TreeSet");

        /** A user class that extends a JDK collection (an LRU cache, say) is drawn as that collection. */
        static String knownBase(ObjectReference object) {
            String type = object.referenceType().name();
            if (isLibrary(type) || !(object.referenceType() instanceof ClassType classType)) return type;
            for (ClassType parent = classType.superclass(); parent != null; parent = parent.superclass())
                if (KNOWN.contains(parent.name())) return parent.name();
            return type;
        }

        String list(String impl, List<Value> items, int size, int capacity) {
            return ",\"kind\":\"list\",\"impl\":" + quote(impl) + ",\"size\":" + size + ",\"capacity\":" + capacity +
                ",\"items\":" + values(items);
        }

        String map(ObjectReference map, String type, boolean set) {
            Value table = field(map, "table");
            int size = intField(map, "size");
            int threshold = intField(map, "threshold");
            boolean linked = knownBase(map).equals("java.util.LinkedHashMap");
            boolean accessOrder = linked && field(map, "accessOrder") instanceof BooleanValue b && b.value();
            int capacity = 0, shown = 0;
            var buckets = new ArrayList<String>();
            var ordered = new ArrayList<String>();
            if (table instanceof ArrayReference array) {
                capacity = array.length();
                List<Value> slots = array.getValues();
                for (int i = 0; i < capacity; i++) {
                    var chain = new ArrayList<String>();
                    Value node = slots.get(i);
                    while (node instanceof ObjectReference n && shown < MAX_ELEMS) {
                        String entry = entry(n, set);
                        chain.add(entry);
                        if (!linked) ordered.add(entry);
                        shown++;
                        node = field(n, "next");
                    }
                    if (!chain.isEmpty()) buckets.add("{\"i\":" + i + ",\"chain\":[" + String.join(",", chain) + "]}");
                }
            }
            if (linked) {
                Value node = field(map, "head");
                while (node instanceof ObjectReference n && ordered.size() < MAX_ELEMS) {
                    ordered.add(entry(n, set));
                    node = field(n, "after");
                }
            }
            return ",\"kind\":" + quote(set ? "set" : "map") + ",\"impl\":" + quote(simple(type)) +
                ",\"size\":" + size + ",\"capacity\":" + capacity + ",\"threshold\":" + threshold +
                (linked ? ",\"linked\":true" : "") + (accessOrder ? ",\"accessOrder\":true" : "") +
                ",\"buckets\":[" + String.join(",", buckets) + "],\"entries\":[" + String.join(",", ordered) + "]";
        }

        String entry(ObjectReference node, boolean set) {
            int hash = intField(node, "hash");
            return "{\"k\":" + value(field(node, "key")) + (set ? "" : ",\"v\":" + value(field(node, "value"))) +
                ",\"h\":" + hash + "}";
        }

        int treeNodes;

        String tree(ObjectReference map, String impl, boolean set) {
            treeNodes = 0;
            var inorder = new ArrayList<String>();
            String root = treeNode(field(map, "root"), set, inorder);
            return ",\"kind\":\"tree\",\"impl\":" + quote(impl) + (set ? ",\"set\":true" : "") +
                ",\"size\":" + intField(map, "size") + ",\"root\":" + root +
                ",\"entries\":[" + String.join(",", inorder) + "]";
        }

        String treeNode(Value node, boolean set, List<String> inorder) {
            if (!(node instanceof ObjectReference n) || treeNodes++ >= MAX_ELEMS) return "null";
            String key = value(field(n, "key"));
            String val = set ? null : value(field(n, "value"));
            boolean black = field(n, "color") instanceof BooleanValue b && b.value();
            String left = treeNode(field(n, "left"), set, inorder);
            inorder.add("{\"k\":" + key + (set ? "" : ",\"v\":" + val) + "}");
            String right = treeNode(field(n, "right"), set, inorder);
            return "{\"k\":" + key + (set ? "" : ",\"v\":" + val) + ",\"red\":" + !black +
                ",\"l\":" + left + ",\"r\":" + right + "}";
        }

        String text(ObjectReference builder, String type) {
            Value data = field(builder, "value");
            int count = intField(builder, "count");
            int coder = intField(builder, "coder");
            var text = new StringBuilder();
            int capacity = 0;
            if (data instanceof ArrayReference bytes) {
                List<Value> raw = bytes.getValues();
                capacity = coder == 0 ? raw.size() : raw.size() / 2;
                for (int i = 0; i < count && i < 2000; i++) {
                    if (coder == 0) text.append((char) (((ByteValue) raw.get(i)).value() & 0xff));
                    else text.append((char) ((((ByteValue) raw.get(2 * i)).value() & 0xff) |
                        ((((ByteValue) raw.get(2 * i + 1)).value() & 0xff) << 8)));
                }
            }
            return ",\"kind\":\"text\",\"impl\":" + quote(simple(type)) + ",\"size\":" + count + ",\"capacity\":" + capacity +
                ",\"text\":" + quote(text.toString());
        }
    }

    static String slot(String name, String value) {
        return "{\"name\":" + quote(name) + ",\"value\":" + value + "}";
    }

    static String quote(String s) {
        StringBuilder out = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 32 || Character.isSurrogate(c)) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
