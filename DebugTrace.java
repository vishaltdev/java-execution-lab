import com.sun.jdi.*;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;

public class DebugTrace {
    static String quote(String s) {
        StringBuilder out = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 32 || Character.isSurrogate(c)) out.append(String.format("\\u%04x", (int)c));
            else out.append(c);
        }
        return out.append('"').toString();
    }

    public static void main(String[] args) throws Exception {
        var connector = Bootstrap.virtualMachineManager().defaultConnector();
        var config = connector.defaultArguments();
        config.get("main").setValue("Main");
        config.get("options").setValue("-Xmx128m -cp \"" + args[0] + "\"");
        VirtualMachine vm = connector.launch(config);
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
            while (count < 1000) {
                EventSet batch = vm.eventQueue().remove();
                for (Event event : batch) {
                    if (event instanceof VMDisconnectEvent) return;
                    if (event instanceof MethodEntryEvent entered && entered.method().name().equals("main")) {
                        entry.disable();
                        var step = requests.createStepRequest(entered.thread(), StepRequest.STEP_LINE, StepRequest.STEP_INTO);
                        for (String filter : new String[]{"java.*", "javax.*", "jdk.*", "sun.*", "com.sun.*"})
                            step.addClassExclusionFilter(filter);
                        step.enable();
                        snapshot(entered);
                        count++;
                    } else if (event instanceof StepEvent step) {
                        snapshot(step);
                        count++;
                    }
                }
                batch.resume();
            }
            System.out.println("{\"notice\":\"Stopped after 1,000 steps.\"}");
        } catch (VMDisconnectedException ignored) {
        } finally {
            child.destroyForcibly();
            stdout.join(500);
            stderr.join(500);
        }
    }

    static void drain(java.io.InputStream stream, String name) {
        try (var reader = new java.io.InputStreamReader(stream)) {
            char[] buffer = new char[1024];
            int total = 0;
            int read;
            while ((read = reader.read(buffer)) != -1) {
                int size = Math.min(read, 4000 - total);
                if (size > 0) {
                    System.out.println("{\"" + name + "\":" + quote(new String(buffer, 0, size)) + "}");
                    total += size;
                }
            }
        } catch (java.io.IOException ignored) {}
    }

    static void snapshot(LocatableEvent event) throws Exception {
        var heap = new java.util.LinkedHashMap<Long, String>();
        var stack = new java.util.ArrayList<String>();
        for (StackFrame frame : event.thread().frames(0, Math.min(10, event.thread().frameCount()))) {
            var locals = new java.util.ArrayList<String>();
            if (frame.thisObject() != null)
                locals.add(quote("this") + ":" + value(frame.thisObject(), heap, 3));
            try {
                for (LocalVariable variable : frame.visibleVariables())
                    locals.add(quote(variable.name()) + ":" + value(frame.getValue(variable), heap, 3));
            } catch (AbsentInformationException ignored) {}
            stack.add("{\"method\":" + quote(method(frame.location())) +
                ",\"line\":" + frame.location().lineNumber() + ",\"locals\":{" + String.join(",", locals) + "}}");
        }
        System.out.println("{\"line\":" + event.location().lineNumber() +
            ",\"method\":" + quote(method(event.location())) +
            ",\"stack\":[" + String.join(",", stack) + "],\"heap\":[" +
            String.join(",", heap.values()) + "]}");
    }

    static String method(Location location) {
        return location.declaringType().name() + "." + location.method().name();
    }

    static String value(Value value, java.util.Map<Long, String> heap, int depth) {
        if (!(value instanceof ObjectReference object)) return quote(value == null ? "null" : value.toString());
        long id = object.uniqueID();
        String type = object.referenceType().name();
        if (!heap.containsKey(id) && heap.size() < 60) {
            var slots = new java.util.ArrayList<String>();
            heap.put(id, "");
            int length = -1;
            if (object instanceof StringReference string) {
                slots.add(slot("value", quote(quote(string.value()))));
            } else if (object instanceof ArrayReference array) {
                length = array.length();
                if (depth > 0) {
                    var elements = array.getValues(0, Math.min(20, length));
                    for (int i = 0; i < elements.size(); i++)
                        slots.add(slot(Integer.toString(i), value(elements.get(i), heap, depth - 1)));
                }
            } else if (depth > 0) {
                for (Field field : object.referenceType().allFields().stream().filter(f -> !f.isStatic()).limit(12).toList())
                    slots.add(slot(field.name(), value(object.getValue(field), heap, depth - 1)));
            }
            heap.put(id, "{\"id\":" + id + ",\"type\":" + quote(type) + ",\"length\":" + length +
                ",\"expanded\":" + (depth > 0) + ",\"slots\":[" + String.join(",", slots) + "]}");
        }
        return "{\"ref\":" + id + ",\"type\":" + quote(type) + "}";
    }

    static String slot(String name, String value) {
        return "{\"name\":" + quote(name) + ",\"value\":" + value + "}";
    }
}
