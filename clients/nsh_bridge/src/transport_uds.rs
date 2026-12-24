//! Unix domain socket transport for length-delimited `preetd` control frames.
//!
//! Wire framing matches `packages/daemon/src/codec.blood`:
//! - 4-byte `u32` little-endian payload length prefix
//! - `1..=MAX_CONTROL_FRAME_BYTES` (1 MiB) Protobuf payload bytes
//!
//! Errors never include payload bytes, socket credentials, or secrets.

use std::io::{self, ErrorKind, Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::path::Path;

use crate::{BridgeTransport, MAX_CONTROL_FRAME};

/// Maximum control-frame payload size in bytes (aligned with `codec.blood`).
pub const MAX_CONTROL_FRAME_BYTES: usize = MAX_CONTROL_FRAME;
/// Fixed length-prefix size in bytes (`u32` little-endian).
pub const FRAME_HEADER_BYTES: usize = 4;

/// Blocking Unix domain socket transport implementing [`BridgeTransport`].
pub struct UdsTransport {
    stream: UnixStream,
}

impl UdsTransport {
    /// Connect to a `preetd` Unix domain socket at `path`.
    pub fn connect(path: impl AsRef<Path>) -> io::Result<Self> {
        let stream = UnixStream::connect(path)?;
        Ok(Self { stream })
    }

    /// Wrap an already-connected [`UnixStream`].
    pub fn from_stream(stream: UnixStream) -> Self {
        Self { stream }
    }

    /// Send one length-delimited frame (`u32 LE` prefix + payload).
    ///
    /// Rejects empty and oversized payloads before writing any bytes.
    pub fn send_frame(&mut self, payload: &[u8]) -> io::Result<()> {
        if payload.is_empty() {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "control frame must not be empty",
            ));
        }
        if payload.len() > MAX_CONTROL_FRAME_BYTES {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "control frame exceeds 1048576 bytes",
            ));
        }

        let header = (payload.len() as u32).to_le_bytes();
        self.stream.write_all(&header)?;
        self.stream.write_all(payload)?;
        self.stream.flush()
    }

    /// Receive one length-delimited frame (`u32 LE` prefix + payload).
    ///
    /// Rejects zero-length, oversized, and truncated frames before allocating
    /// more than [`MAX_CONTROL_FRAME_BYTES`].
    pub fn recv_frame(&mut self) -> io::Result<Vec<u8>> {
        let mut header = [0u8; FRAME_HEADER_BYTES];
        self.stream.read_exact(&mut header).map_err(|err| {
            if err.kind() == ErrorKind::UnexpectedEof {
                io::Error::new(
                    ErrorKind::UnexpectedEof,
                    "malformed frame: truncated length prefix",
                )
            } else {
                err
            }
        })?;

        let declared = u32::from_le_bytes(header) as usize;
        if declared == 0 {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                "control frame must not be empty",
            ));
        }
        if declared > MAX_CONTROL_FRAME_BYTES {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                "control frame exceeds 1048576 bytes",
            ));
        }

        let mut payload = vec![0u8; declared];
        self.stream.read_exact(&mut payload).map_err(|err| {
            if err.kind() == ErrorKind::UnexpectedEof {
                io::Error::new(
                    ErrorKind::UnexpectedEof,
                    "malformed frame: truncated payload",
                )
            } else {
                err
            }
        })?;

        Ok(payload)
    }

    /// Shut down both halves of the underlying Unix domain socket.
    pub fn close(&mut self) -> io::Result<()> {
        match self.stream.shutdown(Shutdown::Both) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == ErrorKind::NotConnected => Ok(()),
            Err(err) => Err(err),
        }
    }
}

impl BridgeTransport for UdsTransport {
    type Error = io::Error;

    fn hello(&mut self, hello_frame: &[u8]) -> Result<Vec<u8>, Self::Error> {
        self.send_frame(hello_frame)?;
        self.recv_frame()
    }

    fn submit(&mut self, command_frame: &[u8]) -> Result<(), Self::Error> {
        self.send_frame(command_frame)
    }

    fn poll(&mut self, out: &mut Vec<u8>) -> Result<usize, Self::Error> {
        let frame = self.recv_frame()?;
        let len = frame.len();
        out.clear();
        out.extend_from_slice(&frame);
        Ok(len)
    }

    fn read_resource(
        &mut self,
        _resource_revision: u64,
        _offset: u64,
        _dst: &mut [u8],
    ) -> Result<usize, Self::Error> {
        Err(io::Error::new(
            ErrorKind::Unsupported,
            "resource reads are not framed over the control UDS",
        ))
    }

    fn cancel(&mut self, _request_id: u64) -> Result<(), Self::Error> {
        Err(io::Error::new(
            ErrorKind::Unsupported,
            "cancel requires an encoded command frame via submit",
        ))
    }

    fn shutdown(&mut self) -> Result<(), Self::Error> {
        self.close()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::net::UnixListener;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::thread;

    struct TempSocketDir {
        dir: PathBuf,
        sock: PathBuf,
    }

    impl TempSocketDir {
        fn new() -> Self {
            static COUNTER: AtomicU64 = AtomicU64::new(0);
            let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
            // Keep path short enough for macOS SUN_LEN (104 bytes).
            let dir = std::env::temp_dir().join(format!("p-{}-{seq}", std::process::id()));
            fs::create_dir_all(&dir).expect("create temp socket dir");
            let sock = dir.join("s");
            Self { dir, sock }
        }
    }

    impl Drop for TempSocketDir {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.sock);
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn uds_round_trip_uses_u32_le_prefix_and_cleans_up() {
        let dir_path;
        let sock_path;
        {
            let tmp = TempSocketDir::new();
            dir_path = tmp.dir.clone();
            sock_path = tmp.sock.clone();

            let listener = UnixListener::bind(&tmp.sock).expect("bind temp listener");
            let server = thread::spawn(move || {
                let (mut peer, _) = listener.accept().expect("accept client");
                let mut header = [0u8; FRAME_HEADER_BYTES];
                peer.read_exact(&mut header).expect("read wire header");
                assert_eq!(header, 5u32.to_le_bytes());

                let mut body = vec![0u8; 5];
                peer.read_exact(&mut body).expect("read wire payload");
                assert_eq!(body, b"hello");

                let reply = b"ready!";
                peer.write_all(&(reply.len() as u32).to_le_bytes())
                    .expect("write reply header");
                peer.write_all(reply).expect("write reply payload");

                let mut srv = UdsTransport::from_stream(peer);
                let cmd = srv.recv_frame().expect("recv submitted frame");
                assert_eq!(cmd, b"cmd");
                srv.send_frame(b"evt").expect("send event frame");
            });

            let mut client = UdsTransport::connect(&tmp.sock).expect("connect client");
            let reply = client.hello(b"hello").expect("hello round-trip");
            assert_eq!(reply, b"ready!");

            client.submit(b"cmd").expect("submit command");
            let mut polled = Vec::new();
            let n = client.poll(&mut polled).expect("poll event");
            assert_eq!(n, 3);
            assert_eq!(polled, b"evt");

            client.shutdown().expect("shutdown client");
            server.join().expect("server thread panicked");
        }

        assert!(!sock_path.exists(), "temp socket file was not removed");
        assert!(!dir_path.exists(), "temp socket dir was not removed");
    }

    #[test]
    fn send_rejects_oversized_and_empty_frames_without_writing() {
        let tmp = TempSocketDir::new();
        let listener = UnixListener::bind(&tmp.sock).expect("bind temp listener");

        let server = thread::spawn(move || {
            let (mut peer, _) = listener.accept().expect("accept client");
            let mut buf = [0u8; 16];
            let n = peer.read(&mut buf).expect("read eof");
            assert_eq!(n, 0, "rejected sends must not write any bytes");
        });

        let mut client = UdsTransport::connect(&tmp.sock).expect("connect client");
        let empty_err = client.send_frame(&[]).expect_err("empty frame must fail");
        assert_eq!(empty_err.kind(), ErrorKind::InvalidInput);

        let oversized = vec![0u8; MAX_CONTROL_FRAME_BYTES + 1];
        let over_err = client
            .send_frame(&oversized)
            .expect_err("oversized frame must fail");
        assert_eq!(over_err.kind(), ErrorKind::InvalidInput);

        drop(client);
        server.join().expect("server thread panicked");
    }

    #[test]
    fn recv_rejects_oversized_prefix_and_zero_length_without_allocating() {
        let tmp = TempSocketDir::new();
        let listener = UnixListener::bind(&tmp.sock).expect("bind temp listener");

        let server = thread::spawn(move || {
            let (mut peer, _) = listener.accept().expect("accept client");
            let oversized = (MAX_CONTROL_FRAME_BYTES as u32) + 1;
            peer.write_all(&oversized.to_le_bytes())
                .expect("write oversized prefix");
            peer.write_all(&0u32.to_le_bytes())
                .expect("write zero-length prefix");
        });

        let mut client = UdsTransport::connect(&tmp.sock).expect("connect client");
        let over_err = client
            .recv_frame()
            .expect_err("oversized prefix must be rejected");
        assert_eq!(over_err.kind(), ErrorKind::InvalidData);

        let zero_err = client
            .recv_frame()
            .expect_err("zero-length prefix must be rejected");
        assert_eq!(zero_err.kind(), ErrorKind::InvalidData);

        server.join().expect("server thread panicked");
    }

    #[test]
    fn recv_rejects_truncated_header_and_payload() {
        let tmp = TempSocketDir::new();
        let listener = UnixListener::bind(&tmp.sock).expect("bind temp listener");

        let server = thread::spawn(move || {
            let (mut peer1, _) = listener.accept().expect("accept first");
            peer1.write_all(&[0x01, 0x02]).expect("write short header");
            drop(peer1);

            let (mut peer2, _) = listener.accept().expect("accept second");
            peer2
                .write_all(&10u32.to_le_bytes())
                .expect("write payload length");
            peer2.write_all(b"part").expect("write partial payload");
            drop(peer2);
        });

        let mut c1 = UdsTransport::connect(&tmp.sock).expect("connect first");
        let h_err = c1.recv_frame().expect_err("truncated header must fail");
        assert_eq!(h_err.kind(), ErrorKind::UnexpectedEof);

        let mut c2 = UdsTransport::connect(&tmp.sock).expect("connect second");
        let p_err = c2.recv_frame().expect_err("truncated payload must fail");
        assert_eq!(p_err.kind(), ErrorKind::UnexpectedEof);

        server.join().expect("server thread panicked");
    }

    #[test]
    fn framing_round_trips_spaces_quotes_and_devanagari() {
        let payload = "preet \"hello\" 'world' — नमस्ते दुनिया".as_bytes();
        let (client_stream, mut peer) = UnixStream::pair().expect("pair stream");
        let mut client = UdsTransport::from_stream(client_stream);

        client.send_frame(payload).expect("send frame");

        let mut header = [0u8; FRAME_HEADER_BYTES];
        peer.read_exact(&mut header).expect("read wire header");
        assert_eq!(header, (payload.len() as u32).to_le_bytes());

        let mut wire = vec![0u8; payload.len()];
        peer.read_exact(&mut wire).expect("read wire payload");
        assert_eq!(wire, payload);

        let reply = "प्रीत \"quoted\" 'ok'".as_bytes();
        peer.write_all(&(reply.len() as u32).to_le_bytes())
            .expect("write reply header");
        peer.write_all(reply).expect("write reply payload");

        let received = client.recv_frame().expect("recv reply frame");
        assert_eq!(received, reply);
        assert_eq!(
            std::str::from_utf8(&received).expect("valid utf-8"),
            "प्रीत \"quoted\" 'ok'"
        );
    }

    #[test]
    fn recv_reassembles_fragmented_frame() {
        let payload = "नमस्ते fragmented \"frame\"".as_bytes();
        let (client_stream, mut peer) = UnixStream::pair().expect("pair stream");
        let mut client = UdsTransport::from_stream(client_stream);

        let mut wire = Vec::with_capacity(FRAME_HEADER_BYTES + payload.len());
        wire.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        wire.extend_from_slice(payload);

        let writer = thread::spawn(move || {
            for byte in wire {
                peer.write_all(&[byte]).expect("write fragment");
                peer.flush().expect("flush fragment");
            }
        });

        let received = client.recv_frame().expect("recv fragmented frame");
        assert_eq!(received, payload);
        writer.join().expect("writer thread panicked");
    }

    #[test]
    fn recv_rejects_truncated_payload_after_fragments() {
        let (client_stream, mut peer) = UnixStream::pair().expect("pair stream");
        let mut client = UdsTransport::from_stream(client_stream);

        let writer = thread::spawn(move || {
            peer.write_all(&8u32.to_le_bytes())
                .expect("write payload length");
            peer.write_all(b"na").expect("write fragment one");
            peer.flush().expect("flush fragment one");
            peer.write_all(b"ma").expect("write fragment two");
            peer.flush().expect("flush fragment two");
        });

        let err = client
            .recv_frame()
            .expect_err("truncated payload must fail");
        assert_eq!(err.kind(), ErrorKind::UnexpectedEof);
        assert_eq!(err.to_string(), "malformed frame: truncated payload");
        writer.join().expect("writer thread panicked");
    }
}
