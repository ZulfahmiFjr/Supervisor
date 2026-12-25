<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\command;

use pocketmine\command\Command;
use pocketmine\command\CommandSender;
use ZulfahmiFjr\SupervisorBridge\Main;

class SupervisorCommand{

    public function __construct(private Main $pl){
    }

    public function execute(CommandSender $s, Command $cmd, array $args):bool{
        $sub = strtolower((string) ($args[0] ?? "status"));
        if($sub === "status"){
            $state = $this->pl->getClient()->getStateLabel();
            $authed = $this->pl->isAuthed() ? "yes" : "no";
            $ffi = $this->pl->getNative()->isNativeActive() ? "Rust FFI (ABI ".$this->pl->getNative()->getAbiVersion().")" : "PHP fallback";
            $q = $this->pl->getScanner()->getQueueSize();
            $sent = $this->pl->getScanner()->getSentCount();
            $s->sendMessage("§l§9»» §r§e§oSupervisorBridge Status§r§f:");
            $s->sendMessage("§f- §e§oConnection§r§f: §a§o".$state." (authed: ".$authed.")§r§f");
            $s->sendMessage("§f- §e§oTarget§r§f: §f§o".$this->pl->getTargetUri()."§r§f");
            $s->sendMessage("§f- §e§oAcceleration§r§f: §b§o".$ffi."§r§f");
            $s->sendMessage("§f- §e§oChunks§r§f: §f§o".$sent." sent, ".$q." queued§r§f");
            return true;
        }
        if($sub === "reconnect"){
            $this->pl->getClient()->reconnect();
            $s->sendMessage("§f§lSupervisor§r§f: §7§oMenyambung ulang koneksi ke backend Supervisor§r§f.");
            return true;
        }
        if($sub === "sync"){
            $this->pl->enqueueAllLoadedWorlds();
            $s->sendMessage("§f§lSupervisor§r§f: §7§oSeluruh chunk world aktif udah dimasukin ke antrean sync§r§f.");
            return true;
        }
        if($sub === "reload"){
            $this->pl->reloadBridgeConfig();
            $s->sendMessage("§f§lSupervisor§r§f: §7§oConfig SupervisorBridge berhasil dimuat ulang trus koneksi disambung ulang§r§f.");
            return true;
        }
        $s->sendMessage("§f§lSupervisor§r§f: §7§oPlease use command§r§f: /supervisor <status|reconnect|sync|reload>");
        return true;
    }
}
