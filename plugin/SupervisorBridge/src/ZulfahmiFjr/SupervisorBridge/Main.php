<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge;

use pocketmine\command\Command;
use pocketmine\command\CommandSender;
use pocketmine\console\ConsoleCommandSender;
use pocketmine\player\Player;
use pocketmine\plugin\PluginBase;
use pocketmine\scheduler\TaskHandler;
use ZulfahmiFjr\SupervisorBridge\command\SupervisorCommand;
use ZulfahmiFjr\SupervisorBridge\event\BridgeListener;
use ZulfahmiFjr\SupervisorBridge\manager\ChunkScanner;
use ZulfahmiFjr\SupervisorBridge\manager\NativeBridge;
use ZulfahmiFjr\SupervisorBridge\service\BridgeLoggerAttachment;
use ZulfahmiFjr\SupervisorBridge\service\WebSocketClient;
use ZulfahmiFjr\SupervisorBridge\task\BridgeTickTask;

class Main extends PluginBase{

    private NativeBridge $native;
    private WebSocketClient $client;
    private ChunkScanner $scanner;
    private SupervisorCommand $cmdHandler;
    private ?BridgeLoggerAttachment $loggerAttachment = null;
    private ?TaskHandler $tickHandler = null;
    private bool $authed = false;
    private string $targetUri = "";
    private int $maxChunksPerTick = 4;
    private int $infoTicks = 20;
    private int $playerPosTicks = 3;
    private int $initialSyncRadius = 6;
    private bool $forwardLogs = true;
    private bool $allowRemoteCommands = true;
    private string $serverToken = "";
    private string $serverDisplayName = "Altay Server";

    public function onEnable():void{
        $this->saveDefaultConfig();
        $this->initNative();
        $this->initBridge();
        $this->cmdHandler = new SupervisorCommand($this);
        $this->getServer()->getPluginManager()->registerEvents(new BridgeListener($this), $this);
        if($this->forwardLogs){
            $this->loggerAttachment = new BridgeLoggerAttachment();
            $this->getServer()->getLogger()->addAttachment($this->loggerAttachment);
        }
        $ffiInfo = $this->native->isNativeActive() ? "Rust FFI active (".$this->native->getLoadedPath().")" : "PHP fallback mode";
        $this->getLogger()->info("SupervisorBridge v3.0.0 enabled targeting ".$this->targetUri." | ".$ffiInfo);
    }

    public function onDisable():void{
        if($this->tickHandler !== null){
            $this->tickHandler->cancel();
            $this->tickHandler = null;
        }
        if($this->loggerAttachment !== null){
            $this->getServer()->getLogger()->removeAttachment($this->loggerAttachment);
            $this->loggerAttachment = null;
        }
        $this->authed = false;
        $this->scanner->clearDiskScans();
        $this->client->disconnect();
    }

    public function onCommand(CommandSender $sender, Command $command, string $label, array $args):bool{
        return $this->cmdHandler->execute($sender, $command, $args);
    }

    public function reloadBridgeConfig():void{
        $this->reloadConfig();
        if($this->tickHandler !== null){
            $this->tickHandler->cancel();
            $this->tickHandler = null;
        }
        $this->client->disconnect();
        $this->authed = false;
        $this->initBridge();
    }

    public function getNative():NativeBridge{
        return $this->native;
    }

    public function getClient():WebSocketClient{
        return $this->client;
    }

    public function getScanner():ChunkScanner{
        return $this->scanner;
    }

    public function isAuthed():bool{
        return $this->authed;
    }

    public function getTargetUri():string{
        return $this->targetUri;
    }

    public function getInfoTicks():int{
        return $this->infoTicks;
    }

    public function getPlayerPosTicks():int{
        return $this->playerPosTicks;
    }

    public function onWsConnected():void{
        $this->authed = false;
        $this->client->sendJson("login.server", ["name" => $this->serverDisplayName, "token" => $this->serverToken, "protocol" => "SVB1"]);
    }

    public function onWsDisconnected():void{
        if($this->authed) $this->getLogger()->warning("SupervisorBridge terputus dari ".$this->targetUri.", bakal nyambung ulang otomatis");
        $this->authed = false;
    }

    public function handleIncomingJson(string $raw):void{
        $pkt = json_decode($raw, true);
        if(!is_array($pkt) || !isset($pkt["type"])) return;
        $type = (string) $pkt["type"];
        $body = is_array($pkt["body"] ?? null) ? $pkt["body"] : [];
        if($type === "login.server"){
            if(!empty($body["status"])){
                $this->authed = true;
                $this->scanner->resetPaletteSync();
                $this->getLogger()->info("SupervisorBridge tersambung ke ".$this->targetUri." (protocol SVB1)");
                $this->syncOnlinePlayers();
                $this->broadcastServerInfo();
                if(!empty($body["req_sync"])) $this->enqueueAllLoadedWorlds();
            }else{
                $this->getLogger()->warning("Login Supervisor ditolak: ".(string) ($body["message"] ?? "invalid token"));
            }
            return;
        }
        if($type === "command" && $this->allowRemoteCommands){
            $cmd = trim((string) ($body["command"] ?? ""));
            if($cmd !== ""){
                $sender = new ConsoleCommandSender($this->getServer(), $this->getServer()->getLanguage());
                $this->getServer()->dispatchCommand($sender, $cmd);
            }
            return;
        }
        if($type === "viewport"){
            $wName = trim((string) ($body["world"] ?? ""));
            $wx = (int) ($body["worldX"] ?? 0);
            $wz = (int) ($body["worldZ"] ?? 0);
            $rad = (int) ($body["radius"] ?? 4);
            $w = $wName !== "" ? $this->getServer()->getWorldManager()->getWorldByName($wName) : $this->getServer()->getWorldManager()->getDefaultWorld();
            if($w !== null) $this->scanner->enqueueRadius($w, $wx, $wz, $rad);
        }
    }

    public function sendPlayerJoin(Player $p):void{
        if(!$this->authed) return;
        $loc = $p->getLocation();
        $wName = $p->getWorld()->getFolderName();
        $face = $this->native->extractSkinFaceBase64($p->getSkin()->getSkinData());
        $data = ["eid" => $p->getId(), "name" => $p->getName(), "world" => $wName, "position" => ["x" => round($loc->getX(), 2), "y" => round($loc->getY(), 2), "z" => round($loc->getZ(), 2), "yaw" => round($loc->getYaw(), 1)], "ping" => $p->getNetworkSession()->getPing()];
        if($face !== null) $data["pixelArray"] = $face;
        $this->client->sendJson("player.join", $data);
    }

    public function syncOnlinePlayers():void{
        foreach($this->getServer()->getOnlinePlayers() as $p) $this->sendPlayerJoin($p);
    }

    public function broadcastPlayerPositions():void{
        foreach($this->getServer()->getOnlinePlayers() as $p){
            $loc = $p->getLocation();
            $this->client->sendJson("entity.position", ["eid" => $p->getId(), "world" => $p->getWorld()->getFolderName(), "position" => ["x" => round($loc->getX(), 2), "y" => round($loc->getY(), 2), "z" => round($loc->getZ(), 2), "yaw" => round($loc->getYaw(), 1)]]);
        }
    }

    public function broadcastServerInfo():void{
        $srv = $this->getServer();
        $memMb = round(memory_get_usage(true) / (1024 * 1024), 1);
        $this->client->sendJson("info", ["serverName" => $this->serverDisplayName, "tps" => round($srv->getTicksPerSecond(), 2), "tpsAverage" => round($srv->getTicksPerSecondAverage(), 2), "memory" => $memMb, "playersOnline" => count($srv->getOnlinePlayers()), "maxPlayers" => $srv->getMaxPlayers(), "ffiActive" => $this->native->isNativeActive()]);
    }

    public function enqueueAllLoadedWorlds():void{
        foreach($this->getServer()->getWorldManager()->getWorlds() as $w) $this->scanner->enqueueWorldLoaded($w, $this->initialSyncRadius);
    }

    public function flushChunks():void{
        $wm = $this->getServer()->getWorldManager();
        $sent = 0;
        while($sent < $this->maxChunksPerTick){
            $item = $this->scanner->popNext();
            if($item === null) break;
            $w = $wm->getWorldByName($item["world"]);
            if($w === null) continue;
            $frame = $this->scanner->scanAndEncode($w, $item["cx"], $item["cz"]);
            if($frame !== null){
                $this->client->sendBinary($frame);
                $sent++;
            }
        }
        $steps = 0;
        $maxSteps = $this->maxChunksPerTick * 3;
        while($sent < $this->maxChunksPerTick && $steps < $maxSteps && $this->scanner->hasActiveDiskScans()){
            $steps++;
            $frame = $this->scanner->scanNextFromDisk();
            if($frame === null) continue;
            $this->client->sendBinary($frame);
            $sent++;
        }
    }

    public function flushLogs():void{
        if($this->loggerAttachment === null) return;
        foreach($this->loggerAttachment->drain(25) as $entry) $this->client->sendJson("log", $entry);
    }

    private function initNative():void{
        $cfgLib = trim((string) $this->getConfig()->get("native-library", ""));
        $pluginRoot = rtrim($this->getFile(), "/\\");
        $dataDir = rtrim($this->getDataFolder(), "/\\");
        $serverNative = rtrim($this->getServer()->getDataPath(), "/\\")."/native/libsupervisor_ffi.so";
        $headerCandidates = [$dataDir."/supervisor_ffi.h", $pluginRoot."/native/supervisor_ffi.h", rtrim($this->getServer()->getDataPath(), "/\\")."/native/supervisor_ffi.h"];
        $headerPath = "";
        foreach($headerCandidates as $cand){
            if(is_file($cand)){
                $headerPath = $cand;
                break;
            }
        }
        $libCandidates = [$cfgLib, $dataDir."/libsupervisor_ffi.so", $serverNative, $pluginRoot."/native/libsupervisor_ffi.so", $pluginRoot."/native/build/libsupervisor_ffi.so"];
        $this->native = new NativeBridge($headerPath, $libCandidates);
    }

    private function initBridge():void{
        $cfg = $this->getConfig();
        $host = trim((string) $cfg->get("host", "127.0.0.1"));
        $port = (int) $cfg->get("port", 27095);
        $tls = (bool) $cfg->get("tls", false);
        $path = trim((string) $cfg->get("path", "/"));
        $tickInterval = max(1, (int) $cfg->get("tick-interval", 2));
        $reconnectSec = max(2, (int) $cfg->get("reconnect-seconds", 5));
        $this->serverToken = trim((string) $cfg->get("token", ""));
        $this->serverDisplayName = trim((string) $cfg->get("server-name", $this->getServer()->getMotd() ?: "Altay Server"));
        $this->maxChunksPerTick = max(1, min(32, (int) $cfg->get("max-chunks-per-tick", 4)));
        $this->infoTicks = max(5, intdiv(max(10, (int) $cfg->get("info-interval-ticks", 40)), $tickInterval));
        $this->playerPosTicks = max(1, intdiv(max(2, (int) $cfg->get("player-pos-interval-ticks", 6)), $tickInterval));
        $this->initialSyncRadius = max(0, (int) $cfg->get("initial-sync-radius", 6));
        $this->forwardLogs = (bool) $cfg->get("forward-logs", true);
        $this->allowRemoteCommands = (bool) $cfg->get("allow-remote-commands", true);
        $compress = (bool) $cfg->get("compress-binary", true);
        $this->targetUri = ($tls ? "wss" : "ws")."://".$host.":".$port.$path;
        $this->scanner = new ChunkScanner($this->native, $compress);
        $this->client = new WebSocketClient($host, $port, $tls, $path, $reconnectSec, $this->native);
        $this->tickHandler = $this->getScheduler()->scheduleRepeatingTask(new BridgeTickTask($this), $tickInterval);
    }
}
