import net from "node:net";

// 테스트용 SMTP 서버: AUTH PLAIN만 받고, 받은 메일 원문·받는 주소를 모읍니다(실제 메일은 나가지 않음).
export async function startFakeSmtp() {
  const messages: string[] = [];
  const rcpt: string[] = [];
  const auth: string[] = [];
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    let data = "";
    const reply = (line: string) => socket.write(`${line}\r\n`);
    reply("220 fake.smtp ESMTP");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf("\r\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            messages.push(data);
            data = "";
            reply("250 OK queued");
          } else {
            data += `${line.startsWith("..") ? line.slice(1) : line}\r\n`;
          }
        } else {
          const command = line.slice(0, 4).toUpperCase();
          if (command === "EHLO") socket.write("250-fake.smtp\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n");
          else if (command === "AUTH") {
            auth.push(line.split(" ")[2] ?? "");
            reply("235 Authentication successful");
          } else if (command === "RCPT") {
            rcpt.push(line.replace(/^RCPT TO:/i, "").trim());
            reply("250 OK");
          } else if (command === "DATA") {
            inData = true;
            reply("354 End data with <CR><LF>.<CR><LF>");
          } else if (command === "QUIT") {
            reply("221 Bye");
            socket.end();
          } else reply("250 OK");
        }
        index = buffer.indexOf("\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  return { port, messages, rcpt, auth, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

// "Subject: =?UTF-8?B?…?= =?UTF-8?Q?…?=" (여러 줄로 접힘) → 원래 글자
export function decodeMailSubject(raw: string) {
  const header = raw.match(/^Subject: (.*(?:\r\n[ \t].*)*)/m)?.[1] ?? "";
  const words = Array.from(header.matchAll(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi));
  if (words.length === 0) return header.trim();
  const bytes = words.flatMap(([, encoding, text]) => {
    if (encoding.toUpperCase() === "B") return Array.from(Buffer.from(text, "base64"));
    return Array.from(Buffer.from(text.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1"));
  });
  return Buffer.from(bytes).toString("utf8");
}
