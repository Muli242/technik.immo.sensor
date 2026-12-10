package de.muli242.raumklima;

import android.content.Context;
import android.net.wifi.WifiManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Kleine Netzwerkbrücke für UPnP-Geräte im Heimnetz:
 *  - search:  SSDP-Suche (UDP), optional gezielt an eine IP-Adresse
 *  - request: HTTP-Aufruf (für SOAP), ohne die Browser-Einschränkungen (CORS, Mixed Content)
 */
@CapacitorPlugin(name = "Upnp")
public class UpnpPlugin extends Plugin {

    @PluginMethod
    public void search(final PluginCall call) {
        final String host = call.getString("host", "");
        final String st = call.getString("st", "ssdp:all");
        final int timeout = call.getInt("timeout", 3000);
        getBridge().execute(() -> {
            WifiManager.MulticastLock lock = null;
            try {
                WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    lock = wifi.createMulticastLock("raumklima-upnp");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
                Map<String, JSObject> found = new LinkedHashMap<>();
                try (DatagramSocket socket = new DatagramSocket()) {
                    socket.setSoTimeout(400);
                    byte[] msg = ("M-SEARCH * HTTP/1.1\r\n"
                            + "HOST: 239.255.255.250:1900\r\n"
                            + "MAN: \"ssdp:discover\"\r\n"
                            + "MX: 2\r\n"
                            + "ST: " + st + "\r\n\r\n").getBytes(StandardCharsets.UTF_8);
                    for (int round = 0; round < 2; round++) {
                        try {
                            socket.send(new DatagramPacket(msg, msg.length, InetAddress.getByName("239.255.255.250"), 1900));
                        } catch (Exception ignored) {
                            // Multicast nicht möglich: gezielte Anfrage genügt oft
                        }
                        if (host != null && !host.isEmpty()) {
                            socket.send(new DatagramPacket(msg, msg.length, InetAddress.getByName(host), 1900));
                        }
                    }
                    long end = System.currentTimeMillis() + timeout;
                    while (System.currentTimeMillis() < end) {
                        try {
                            DatagramPacket packet = new DatagramPacket(new byte[4096], 4096);
                            socket.receive(packet);
                            String text = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8);
                            String location = header(text, "LOCATION");
                            if (location.isEmpty()) continue;
                            JSObject device = new JSObject();
                            device.put("ip", packet.getAddress().getHostAddress());
                            device.put("location", location);
                            device.put("st", header(text, "ST"));
                            device.put("usn", header(text, "USN"));
                            device.put("server", header(text, "SERVER"));
                            found.put(location, device);
                        } catch (SocketTimeoutException ignored) {
                            // weiter warten bis zum Ende der Suchzeit
                        }
                    }
                }
                JSArray list = new JSArray();
                for (JSObject device : found.values()) list.put(device);
                JSObject result = new JSObject();
                result.put("devices", list);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Suche fehlgeschlagen: " + e.getMessage());
            } finally {
                if (lock != null && lock.isHeld()) lock.release();
            }
        });
    }

    @PluginMethod
    public void request(final PluginCall call) {
        final String url = call.getString("url");
        final String method = call.getString("method", "POST");
        final String body = call.getString("body", "");
        final int timeout = call.getInt("timeout", 5000);
        final JSObject headers = call.getObject("headers", new JSObject());
        if (url == null) {
            call.reject("url fehlt");
            return;
        }
        getBridge().execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod(method);
                connection.setConnectTimeout(timeout);
                connection.setReadTimeout(timeout);
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    connection.setRequestProperty(key, headers.optString(key));
                }
                if (!"GET".equals(method) && !body.isEmpty()) {
                    connection.setDoOutput(true);
                    try (OutputStream out = connection.getOutputStream()) {
                        out.write(body.getBytes(StandardCharsets.UTF_8));
                    }
                }
                int status = connection.getResponseCode();
                InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                String text = "";
                if (in != null) {
                    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                    byte[] chunk = new byte[4096];
                    int n;
                    while ((n = in.read(chunk)) > 0) buffer.write(chunk, 0, n);
                    text = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
                }
                JSObject result = new JSObject();
                result.put("status", status);
                result.put("body", text);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Anfrage fehlgeschlagen: " + e.getMessage());
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    private static String header(String response, String name) {
        for (String line : response.split("\r\n")) {
            int colon = line.indexOf(':');
            if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase(name)) {
                return line.substring(colon + 1).trim();
            }
        }
        return "";
    }
}
