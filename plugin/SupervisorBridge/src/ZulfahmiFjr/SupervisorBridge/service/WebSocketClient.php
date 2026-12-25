<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\service;

use ZulfahmiFjr\SupervisorBridge\manager\NativeBridge;

class WebSocketClient{

    private const STATE_DISCONNECTED = 0;
    private const STATE_HANDSHAKING = 1;
    private const STATE_OPEN = 2;

    /** @var resource|null */
    private $socket = null;
    private int $state = self::STATE_DISCONNECTED;
    private string $readBuf = "";
    private string $writeBuf = "";
    private float $lastAttempt = 0.0;
    private float $handshakeStarted = 0.0;

    public function __construct(
        private string $host,
        private int $port,
        private bool $tls,
        private string $path,
        private int $reconnectSeconds,
        private NativeBridge $native
    ){
    }

    public function isOpen():bool{
        return $this->state === self::STATE_OPEN;
    }

    public function getStateLabel():string{
        return match($this->state){
            self::STATE_OPEN => "connected",
            self::STATE_HANDSHAKING => "handshaking",
            default => "disconnected"
        };
    }

    public function reconnect():void{
        $this->disconnect();
        $this->lastAttempt = 0.0;
    }

    public function disconnect():void{
        if(is_resource($this->socket)){
            if($this->state === self::STATE_OPEN) @fwrite($this->socket, $this->native->packWsFrame(0x08, ""));
            @fclose($this->socket);
        }
        $this->socket = null;
        $this->state = self::STATE_DISCONNECTED;
        $this->readBuf = "";
        $this->writeBuf = "";
    }

    public function sendJson(string $type, array $body):bool{
        if($this->state !== self::STATE_OPEN) return false;
        $encoded = json_encode(["type" => $type, "body" => $body], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if(!is_string($encoded)) return false;
        $this->writeBuf .= $this->native->packWsFrame(0x01, $encoded);
        $this->flushWrite();
        return true;
    }

    public function sendBinary(string $bytes):bool{
        if($this->state !== self::STATE_OPEN) return false;
        $this->writeBuf .= $this->native->packWsFrame(0x02, $bytes);
        $this->flushWrite();
        return true;
    }

    /** @return array{connected:bool,disconnected:bool,messages:array<int,array{opcode:int,payload:string}>} */
    public function poll():array{
        $result = ["connected" => false, "disconnected" => false, "messages" => []];
        $now = microtime(true);
        if($this->state === self::STATE_DISCONNECTED){
            if(($now - $this->lastAttempt) < $this->reconnectSeconds) return $result;
            $this->lastAttempt = $now;
            $this->startConnect();
            return $result;
        }
        if(!is_resource($this->socket)){
            $this->disconnect();
            $result["disconnected"] = true;
            return $result;
        }
        $this->flushWrite();
        $chunk = @fread($this->socket, 65536);
        if(is_string($chunk) && $chunk !== ""){
            $this->readBuf .= $chunk;
        }elseif(feof($this->socket)){
            $this->disconnect();
            $result["disconnected"] = true;
            return $result;
        }
        if($this->state === self::STATE_HANDSHAKING){
            $sep = strpos($this->readBuf, "\r\n\r\n");
            if($sep !== false){
                $headers = substr($this->readBuf, 0, $sep);
                $this->readBuf = substr($this->readBuf, $sep + 4);
                if(stripos($headers, " 101 ") !== false){
                    $this->state = self::STATE_OPEN;
                    $result["connected"] = true;
                }else{
                    $this->disconnect();
                    $result["disconnected"] = true;
                    return $result;
                }
            }elseif(($now - $this->handshakeStarted) > 6.0){
                $this->disconnect();
                $result["disconnected"] = true;
                return $result;
            }
        }
        if($this->state === self::STATE_OPEN){
            while(($frame = $this->popFrame()) !== null){
                if($frame["opcode"] === 0x09){
                    $this->writeBuf .= $this->native->packWsFrame(0x0A, $frame["payload"]);
                    $this->flushWrite();
                }elseif($frame["opcode"] === 0x08){
                    $this->disconnect();
                    $result["disconnected"] = true;
                    break;
                }elseif($frame["opcode"] === 0x01 || $frame["opcode"] === 0x02){
                    $result["messages"][] = $frame;
                }
            }
        }
        return $result;
    }

    private function startConnect():void{
        $scheme = $this->tls ? "ssl" : "tcp";
        $uri = $scheme."://".$this->host.":".$this->port;
        $ctx = stream_context_create(["ssl" => ["verify_peer" => false, "verify_peer_name" => false]]);
        $errno = 0;
        $errstr = "";
        $sock = @stream_socket_client($uri, $errno, $errstr, 2.0, STREAM_CLIENT_CONNECT | STREAM_CLIENT_ASYNC_CONNECT, $ctx);
        if(!is_resource($sock)) return;
        stream_set_blocking($sock, false);
        stream_set_read_buffer($sock, 0);
        stream_set_write_buffer($sock, 0);
        $this->socket = $sock;
        $this->state = self::STATE_HANDSHAKING;
        $this->handshakeStarted = microtime(true);
        $this->readBuf = "";
        $key = base64_encode(random_bytes(16));
        $reqPath = str_starts_with($this->path, "/") ? $this->path : "/".$this->path;
        $req = "GET ".$reqPath." HTTP/1.1\r\nHost: ".$this->host.":".$this->port."\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ".$key."\r\nSec-WebSocket-Version: 13\r\n\r\n";
        $this->writeBuf = $req;
        $this->flushWrite();
    }

    private function flushWrite():void{
        if(!is_resource($this->socket) || $this->writeBuf === "") return;
        $written = @fwrite($this->socket, $this->writeBuf);
        if(is_int($written) && $written > 0){
            $this->writeBuf = substr($this->writeBuf, $written);
        }elseif($written === false){
            $this->disconnect();
        }
    }

    /** @return array{opcode:int,payload:string}|null */
    private function popFrame():?array{
        $bufLen = strlen($this->readBuf);
        if($bufLen < 2) return null;
        $b1 = ord($this->readBuf[0]);
        $b2 = ord($this->readBuf[1]);
        $opcode = $b1 & 0x0f;
        $masked = ($b2 & 0x80) !== 0;
        $len = $b2 & 0x7f;
        $off = 2;
        if($len === 126){
            if($bufLen < 4) return null;
            $len = unpack("n", substr($this->readBuf, 2, 2))[1];
            $off = 4;
        }elseif($len === 127){
            if($bufLen < 10) return null;
            $len = unpack("J", substr($this->readBuf, 2, 8))[1];
            $off = 10;
        }
        $maskKey = "";
        if($masked){
            if($bufLen < $off + 4) return null;
            $maskKey = substr($this->readBuf, $off, 4);
            $off += 4;
        }
        if($bufLen < $off + $len) return null;
        $payload = substr($this->readBuf, $off, $len);
        $this->readBuf = substr($this->readBuf, $off + $len);
        if($masked && $len > 0){
            for($i = 0; $i < $len; $i++) $payload[$i] = $payload[$i] ^ $maskKey[$i & 3];
        }
        return ["opcode" => $opcode, "payload" => $payload];
    }
}
