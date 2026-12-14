package de.muli242.raumklima;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.Base64;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Minimaler WebSocket-Client (RFC 6455) für Geräte im Heimnetz, z. B. Samsung-Fernseher.
 * Ohne Fremdbibliothek. Das selbst signierte Zertifikat des Fernsehers wird nur akzeptiert,
 * wenn insecure = true gesetzt ist (der Aufrufer prüft, dass die Adresse im Heimnetz liegt).
 */
final class TvSocket implements AutoCloseable {
    private static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int MAX_MESSAGE = 4 * 1024 * 1024;

    private final Socket socket;
    private final InputStream in;
    private final OutputStream out;
    private final SecureRandom random = new SecureRandom();
    private volatile boolean closed;

    private TvSocket(Socket socket, InputStream in, OutputStream out) {
        this.socket = socket;
        this.in = in;
        this.out = out;
    }

    static TvSocket open(String url, boolean insecure, int timeoutMs) throws Exception {
        URI uri = new URI(url);
        boolean tls = "wss".equalsIgnoreCase(uri.getScheme());
        if (!tls && !"ws".equalsIgnoreCase(uri.getScheme())) throw new IOException("Nur ws:// und wss:// werden unterstützt");
        String host = uri.getHost();
        int port = uri.getPort() > 0 ? uri.getPort() : (tls ? 443 : 80);
        String path = uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/" : uri.getRawPath();
        if (uri.getRawQuery() != null) path += "?" + uri.getRawQuery();

        Socket plain = new Socket();
        plain.connect(new InetSocketAddress(host, port), timeoutMs);
        plain.setTcpNoDelay(true);
        plain.setSoTimeout(timeoutMs);
        Socket socket = plain;
        if (tls) {
            SSLContext context = SSLContext.getInstance("TLS");
            if (insecure) {
                context.init(null, new TrustManager[] {new X509TrustManager() {
                    public void checkClientTrusted(X509Certificate[] chain, String authType) {}
                    public void checkServerTrusted(X509Certificate[] chain, String authType) {}
                    public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
                }}, new SecureRandom());
            } else {
                context.init(null, null, null);
            }
            SSLSocket ssl = (SSLSocket) context.getSocketFactory().createSocket(plain, host, port, true);
            ssl.startHandshake();
            socket = ssl;
        }

        InputStream in = socket.getInputStream();
        OutputStream out = socket.getOutputStream();
        byte[] keyBytes = new byte[16];
        new SecureRandom().nextBytes(keyBytes);
        String key = Base64.getEncoder().encodeToString(keyBytes);
        String request = "GET " + path + " HTTP/1.1\r\n"
                + "Host: " + host + ":" + port + "\r\n"
                + "Upgrade: websocket\r\n"
                + "Connection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + key + "\r\n"
                + "Sec-WebSocket-Version: 13\r\n\r\n";
        out.write(request.getBytes(StandardCharsets.US_ASCII));
        out.flush();

        // Antwortkopf Byte für Byte lesen, damit keine Nutzdaten verschluckt werden
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int state = 0;
        while (state < 4) {
            int b = in.read();
            if (b < 0) throw new IOException("Verbindung beim Aufbau geschlossen");
            head.write(b);
            if (head.size() > 16384) throw new IOException("Antwortkopf zu groß");
            if ((b == '\r' && (state == 0 || state == 2)) || (b == '\n' && (state == 1 || state == 3))) state++;
            else state = b == '\r' ? 1 : 0;
        }
        String response = new String(head.toByteArray(), StandardCharsets.ISO_8859_1);
        String statusLine = response.split("\r\n", 2)[0];
        if (!statusLine.contains(" 101")) throw new IOException("Kein WebSocket-Upgrade: " + statusLine);
        String expected = Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1").digest((key + GUID).getBytes(StandardCharsets.US_ASCII)));
        boolean accepted = false;
        for (String line : response.split("\r\n")) {
            if (line.toLowerCase().startsWith("sec-websocket-accept:") && line.substring(21).trim().equals(expected)) accepted = true;
        }
        if (!accepted) throw new IOException("Ungültige WebSocket-Antwort");
        socket.setSoTimeout(0);
        return new TvSocket(socket, in, out);
    }

    synchronized void sendText(String text) throws IOException {
        writeFrame(0x1, text.getBytes(StandardCharsets.UTF_8));
    }

    private synchronized void writeFrame(int opcode, byte[] payload) throws IOException {
        if (closed) throw new IOException("Verbindung geschlossen");
        ByteArrayOutputStream frame = new ByteArrayOutputStream();
        frame.write(0x80 | opcode);
        if (payload.length < 126) {
            frame.write(0x80 | payload.length);
        } else if (payload.length <= 0xFFFF) {
            frame.write(0x80 | 126);
            frame.write(payload.length >> 8);
            frame.write(payload.length & 0xFF);
        } else {
            frame.write(0x80 | 127);
            for (int shift = 56; shift >= 0; shift -= 8) frame.write((int) (((long) payload.length) >> shift) & 0xFF);
        }
        byte[] mask = new byte[4];
        random.nextBytes(mask);
        frame.write(mask);
        for (int i = 0; i < payload.length; i++) frame.write(payload[i] ^ mask[i % 4]);
        out.write(frame.toByteArray());
        out.flush();
    }

    /** Liest die nächste Textnachricht. Gibt null zurück, wenn die Verbindung geschlossen wurde. */
    String readText() throws IOException {
        ByteArrayOutputStream message = null;
        while (true) {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = in.read();
            if (b1 < 0) return null;
            boolean fin = (b0 & 0x80) != 0;
            int opcode = b0 & 0x0F;
            boolean masked = (b1 & 0x80) != 0;
            long length = b1 & 0x7F;
            if (length == 126) {
                length = (readByte() << 8) | readByte();
            } else if (length == 127) {
                length = 0;
                for (int i = 0; i < 8; i++) length = (length << 8) | readByte();
            }
            if (length > MAX_MESSAGE) throw new IOException("Nachricht zu groß");
            byte[] mask = null;
            if (masked) {
                mask = new byte[4];
                readFully(mask);
            }
            byte[] payload = new byte[(int) length];
            readFully(payload);
            if (mask != null) for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];

            switch (opcode) {
                case 0x8: // Close
                    try { writeFrame(0x8, new byte[0]); } catch (IOException ignored) { }
                    return null;
                case 0x9: // Ping
                    writeFrame(0xA, payload);
                    break;
                case 0xA: // Pong
                    break;
                case 0x1:
                case 0x0:
                case 0x2:
                    if (opcode != 0x0) message = new ByteArrayOutputStream();
                    if (message == null) break;
                    if (opcode != 0x2) message.write(payload);
                    if (message.size() > MAX_MESSAGE) throw new IOException("Nachricht zu groß");
                    if (fin) {
                        String text = new String(message.toByteArray(), StandardCharsets.UTF_8);
                        message = null;
                        if (opcode != 0x2) return text;
                    }
                    break;
                default:
                    break;
            }
        }
    }

    private int readByte() throws IOException {
        int b = in.read();
        if (b < 0) throw new IOException("Verbindung unterbrochen");
        return b;
    }

    private void readFully(byte[] buffer) throws IOException {
        int offset = 0;
        while (offset < buffer.length) {
            int n = in.read(buffer, offset, buffer.length - offset);
            if (n < 0) throw new IOException("Verbindung unterbrochen");
            offset += n;
        }
    }

    boolean isClosed() {
        return closed;
    }

    @Override
    public void close() {
        closed = true;
        try { socket.close(); } catch (IOException ignored) { }
    }
}
