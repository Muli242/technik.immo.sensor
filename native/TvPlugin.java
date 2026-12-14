package de.muli242.raumklima;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.URI;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Brücke zu Fernsehern im Heimnetz (Samsung Tizen):
 *  - open/send/close: WebSocket (auch wss:// mit selbst signiertem Zertifikat, nur für Adressen im Heimnetz)
 *  - wake: Wake-on-LAN (Magic Packet)
 * Nachrichten und das Ende der Verbindung kommen als Ereignisse "tvMessage" und "tvClose".
 */
@CapacitorPlugin(name = "Tv")
public class TvPlugin extends Plugin {
    private final Map<String, TvSocket> sockets = new ConcurrentHashMap<>();

    private static boolean isHomeNetwork(String host) {
        try {
            InetAddress address = InetAddress.getByName(host);
            return address.isSiteLocalAddress() || address.isLinkLocalAddress() || address.isLoopbackAddress();
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void open(final PluginCall call) {
        final String id = call.getString("id");
        final String url = call.getString("url");
        if (id == null || url == null) {
            call.reject("id oder url fehlt");
            return;
        }
        getBridge().execute(() -> {
            try {
                String host = new URI(url).getHost();
                if (host == null || !isHomeNetwork(host)) {
                    call.reject("Nur Adressen im Heimnetz sind erlaubt.");
                    return;
                }
                TvSocket old = sockets.remove(id);
                if (old != null) old.close();
                final TvSocket socket = TvSocket.open(url, true, 6000);
                sockets.put(id, socket);
                Thread reader = new Thread(() -> {
                    try {
                        String text;
                        while ((text = socket.readText()) != null) {
                            JSObject event = new JSObject();
                            event.put("id", id);
                            event.put("text", text);
                            notifyListeners("tvMessage", event);
                        }
                    } catch (Exception ignored) {
                        // Verbindung beendet
                    } finally {
                        sockets.remove(id, socket);
                        socket.close();
                        JSObject event = new JSObject();
                        event.put("id", id);
                        notifyListeners("tvClose", event);
                    }
                }, "tv-reader-" + id);
                reader.setDaemon(true);
                reader.start();
                call.resolve();
            } catch (Exception e) {
                call.reject("Verbindung fehlgeschlagen: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void send(final PluginCall call) {
        final String id = call.getString("id");
        final String text = call.getString("text", "");
        final TvSocket socket = id == null ? null : sockets.get(id);
        if (socket == null) {
            call.reject("Nicht verbunden");
            return;
        }
        getBridge().execute(() -> {
            try {
                socket.sendText(text);
                call.resolve();
            } catch (Exception e) {
                call.reject("Senden fehlgeschlagen: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void close(final PluginCall call) {
        final String id = call.getString("id");
        TvSocket socket = id == null ? null : sockets.remove(id);
        if (socket != null) socket.close();
        call.resolve();
    }

    /** Wake-on-LAN: sendet ein Magic Packet per UDP-Broadcast. */
    @PluginMethod
    public void wake(final PluginCall call) {
        final String mac = call.getString("mac", "");
        final String host = call.getString("host", "");
        getBridge().execute(() -> {
            try {
                String hex = mac.replaceAll("[^0-9A-Fa-f]", "");
                if (hex.length() != 12) {
                    call.reject("Die MAC-Adresse ist ungültig.");
                    return;
                }
                byte[] macBytes = new byte[6];
                for (int i = 0; i < 6; i++) macBytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
                byte[] packet = new byte[6 + 16 * 6];
                for (int i = 0; i < 6; i++) packet[i] = (byte) 0xFF;
                for (int i = 0; i < 16; i++) System.arraycopy(macBytes, 0, packet, 6 + i * 6, 6);

                Set<String> targets = new LinkedHashSet<>();
                targets.add("255.255.255.255");
                String[] parts = host.split("\\.");
                if (parts.length == 4) targets.add(parts[0] + "." + parts[1] + "." + parts[2] + ".255");
                int sent = 0;
                try (DatagramSocket socket = new DatagramSocket()) {
                    socket.setBroadcast(true);
                    for (String target : targets) {
                        for (int port : new int[] {9, 7}) {
                            try {
                                socket.send(new DatagramPacket(packet, packet.length, InetAddress.getByName(target), port));
                                sent++;
                            } catch (Exception ignored) {
                                // nächstes Ziel versuchen
                            }
                        }
                    }
                }
                if (sent == 0) {
                    call.reject("Das Einschalt-Signal konnte nicht gesendet werden.");
                    return;
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Einschalten fehlgeschlagen: " + e.getMessage());
            }
        });
    }
}
