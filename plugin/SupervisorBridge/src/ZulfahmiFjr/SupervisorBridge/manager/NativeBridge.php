<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\manager;

use FFI;
use Throwable;

class NativeBridge{

    private ?FFI $ffi = null;
    private string $loadedPath = "";
    private int $abiVersion = 0;

    public function __construct(string $headerPath, array $candidatePaths){
        if(!extension_loaded("ffi") || !class_exists(FFI::class)) return;
        if(!is_file($headerPath)) return;
        $cdef = file_get_contents($headerPath);
        if(!is_string($cdef) || trim($cdef) === "") return;
        foreach($candidatePaths as $path){
            if(!is_string($path) || $path === "" || !is_file($path)) continue;
            try{
                $inst = FFI::cdef($cdef, $path);
                $ver = (int) $inst->sv_ffi_version();
                if($ver === 300){
                    $this->ffi = $inst;
                    $this->loadedPath = $path;
                    $this->abiVersion = $ver;
                    return;
                }
            }catch(Throwable $_){
                continue;
            }
        }
    }

    public function isNativeActive():bool{
        return $this->ffi !== null;
    }

    public function getLoadedPath():string{
        return $this->loadedPath;
    }

    public function getAbiVersion():int{
        return $this->abiVersion;
    }

    public function encodeChunkFrame(string $world, int $cx, int $cz, array $ids, array $ys, array $ds, array $palette, bool $compress):string{
        $palBlob = "";
        $palCount = 0;
        foreach($palette as $id => $name){
            $clean = substr((string) $name, 0, 255);
            $palBlob .= pack("vC", ((int) $id) & 0xffff, strlen($clean)).$clean;
            $palCount++;
        }
        $payload = "";
        if($this->ffi !== null){
            $wLen = strlen($world);
            $pLen = strlen($palBlob);
            $cap = 2 + $wLen + 2 + $pLen + 2 + 8 + (256 * 5);
            $cIds = FFI::new("uint16_t[256]");
            $cYs = FFI::new("int16_t[256]");
            $cDs = FFI::new("uint8_t[256]");
            for($i = 0; $i < 256; $i++){
                $cIds[$i] = ($ids[$i] ?? 0) & 0xffff;
                $cYs[$i] = max(-32768, min(32767, (int) ($ys[$i] ?? 0)));
                $cDs[$i] = max(0, min(255, (int) ($ds[$i] ?? 0)));
            }
            $cWorld = FFI::new("uint8_t[".max(1, $wLen)."]");
            if($wLen > 0) FFI::memcpy($cWorld, $world, $wLen);
            $cPal = FFI::new("uint8_t[".max(1, $pLen)."]");
            if($pLen > 0) FFI::memcpy($cPal, $palBlob, $pLen);
            $cOut = FFI::new("uint8_t[".$cap."]");
            $written = (int) $this->ffi->sv_encode_chunk_payload($cWorld, $wLen, $cx, $cz, $cIds, $cYs, $cDs, $cPal, $pLen, $palCount, $cOut, $cap);
            if($written > 0) $payload = FFI::string($cOut, $written);
        }
        if($payload === ""){
            $payload = pack("v", strlen($world)).$world.pack("v", $palCount).$palBlob.pack("vVV", 1, $cx & 0xffffffff, $cz & 0xffffffff);
            for($i = 0; $i < 256; $i++) $payload .= pack("vvC", ($ids[$i] ?? 0) & 0xffff, ($ys[$i] ?? 0) & 0xffff, ($ds[$i] ?? 0) & 0xff);
        }
        $flags = 0;
        $body = $payload;
        if($compress && strlen($payload) > 128 && function_exists("gzcompress")){
            $comp = gzcompress($payload, 5);
            if(is_string($comp) && strlen($comp) < strlen($payload)){
                $body = $comp;
                $flags = 1;
            }
        }
        if($this->ffi !== null){
            $bLen = strlen($body);
            $cBody = FFI::new("uint8_t[".max(1, $bLen)."]");
            if($bLen > 0) FFI::memcpy($cBody, $body, $bLen);
            $cFrame = FFI::new("uint8_t[".(6 + $bLen)."]");
            $fLen = (int) $this->ffi->sv_wrap_svb1_header(1, $flags, $cBody, $bLen, $cFrame, 6 + $bLen);
            if($fLen > 0) return FFI::string($cFrame, $fLen);
        }
        return "SVB1".chr(1).chr($flags).$body;
    }

    public function extractSkinFaceBase64(string $skinData):?string{
        $len = strlen($skinData);
        if($len !== 8192 && $len !== 16384 && $len !== 65536) return null;
        if($this->ffi !== null){
            $cSkin = FFI::new("uint8_t[".$len."]");
            FFI::memcpy($cSkin, $skinData, $len);
            $cOut = FFI::new("uint8_t[256]");
            $written = (int) $this->ffi->sv_extract_skin_face($cSkin, $len, $cOut, 256);
            if($written === 256) return base64_encode(FFI::string($cOut, 256));
        }
        $width = $len === 65536 ? 128 : 64;
        $scale = $len === 65536 ? 2 : 1;
        $hasOverlay = $len !== 8192;
        $out = "";
        for($fy = 0; $fy < 8; $fy++){
            for($fx = 0; $fx < 8; $fx++){
                $bx = (8 + $fx) * $scale;
                $by = (8 + $fy) * $scale;
                $baseOff = ($by * $width + $bx) * 4;
                $r = ord($skinData[$baseOff]);
                $g = ord($skinData[$baseOff + 1]);
                $b = ord($skinData[$baseOff + 2]);
                if($hasOverlay){
                    $hx = (40 + $fx) * $scale;
                    $hy = (8 + $fy) * $scale;
                    $hatOff = ($hy * $width + $hx) * 4;
                    $ha = ord($skinData[$hatOff + 3]);
                    if($ha > 0){
                        $inv = 255 - $ha;
                        $r = intdiv(ord($skinData[$hatOff]) * $ha + $r * $inv, 255);
                        $g = intdiv(ord($skinData[$hatOff + 1]) * $ha + $g * $inv, 255);
                        $b = intdiv(ord($skinData[$hatOff + 2]) * $ha + $b * $inv, 255);
                    }
                }
                $out .= chr($r).chr($g).chr($b).chr(255);
            }
        }
        return base64_encode($out);
    }

    public function packWsFrame(int $opcode, string $payload):string{
        $len = strlen($payload);
        $maskBytes = random_bytes(4);
        if($this->ffi !== null){
            $maskKey = unpack("N", $maskBytes)[1];
            $cap = $len + 16;
            $cPayload = FFI::new("uint8_t[".max(1, $len)."]");
            if($len > 0) FFI::memcpy($cPayload, $payload, $len);
            $cOut = FFI::new("uint8_t[".$cap."]");
            $written = (int) $this->ffi->sv_pack_ws_frame($opcode & 0x0f, $cPayload, $len, $maskKey, $cOut, $cap);
            if($written > 0) return FFI::string($cOut, $written);
        }
        $header = chr(0x80 | ($opcode & 0x0f));
        if($len < 126){
            $header .= chr(0x80 | $len);
        }elseif($len <= 65535){
            $header .= chr(0x80 | 126).pack("n", $len);
        }else{
            $header .= chr(0x80 | 127).pack("J", $len);
        }
        $masked = $payload;
        for($i = 0; $i < $len; $i++) $masked[$i] = $payload[$i] ^ $maskBytes[$i & 3];
        return $header.$maskBytes.$masked;
    }
}
