<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\service;

use pmmp\thread\ThreadSafeArray;
use pocketmine\thread\log\ThreadSafeLoggerAttachment;

class BridgeLoggerAttachment extends ThreadSafeLoggerAttachment{

    /** @var ThreadSafeArray<int, string> */
    private ThreadSafeArray $queue;

    public function __construct(){
        $this->queue = new ThreadSafeArray();
    }

    public function log(string $level, string $message):void{
        if($this->queue->count() >= 200) $this->queue->shift();
        $clean = preg_replace('/\x1b\[[0-9;]*m/', '', $message) ?? $message;
        $this->queue[] = $level."|".trim($clean);
    }

    /** @return array<int, array{level:string,message:string}> */
    public function drain(int $max = 30):array{
        $out = [];
        while(count($out) < $max && ($raw = $this->queue->shift()) !== null){
            $pos = strpos((string) $raw, "|");
            if($pos === false) continue;
            $lvl = strtolower(substr((string) $raw, 0, $pos));
            $msg = substr((string) $raw, $pos + 1);
            if($msg !== "") $out[] = ["level" => $lvl, "message" => $msg];
        }
        return $out;
    }
}
