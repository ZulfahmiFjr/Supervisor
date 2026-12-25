<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\event;

use pocketmine\event\block\BlockBreakEvent;
use pocketmine\event\block\BlockPlaceEvent;
use pocketmine\event\entity\EntityTeleportEvent;
use pocketmine\event\Listener;
use pocketmine\event\player\PlayerChangeSkinEvent;
use pocketmine\event\player\PlayerChatEvent;
use pocketmine\event\player\PlayerJoinEvent;
use pocketmine\event\player\PlayerQuitEvent;
use pocketmine\event\world\ChunkLoadEvent;
use pocketmine\player\Player;
use ZulfahmiFjr\SupervisorBridge\Main;

class BridgeListener implements Listener{

    public function __construct(private Main $pl){
    }

    public function onChunkLoad(ChunkLoadEvent $e):void{
        $this->pl->getScanner()->enqueue($e->getWorld()->getFolderName(), $e->getChunkX(), $e->getChunkZ());
    }

    public function onBlockBreak(BlockBreakEvent $e):void{
        if($e->isCancelled()) return;
        $pos = $e->getBlock()->getPosition();
        $this->pl->getScanner()->enqueue($pos->getWorld()->getFolderName(), $pos->getFloorX() >> 4, $pos->getFloorZ() >> 4);
    }

    public function onBlockPlace(BlockPlaceEvent $e):void{
        if($e->isCancelled()) return;
        foreach($e->getTransaction()->getBlocks() as [$x, $y, $z, $b]){
            $w = $e->getPlayer()->getWorld();
            $this->pl->getScanner()->enqueue($w->getFolderName(), ((int) $x) >> 4, ((int) $z) >> 4);
            break;
        }
    }

    public function onPlayerJoin(PlayerJoinEvent $e):void{
        $this->pl->sendPlayerJoin($e->getPlayer());
    }

    public function onPlayerQuit(PlayerQuitEvent $e):void{
        $p = $e->getPlayer();
        $this->pl->getClient()->sendJson("player.leave", ["eid" => $p->getId(), "name" => $p->getName()]);
    }

    public function onPlayerChat(PlayerChatEvent $e):void{
        if($e->isCancelled()) return;
        $p = $e->getPlayer();
        $this->pl->getClient()->sendJson("player.message", ["eid" => $p->getId(), "name" => $p->getName(), "message" => $e->getMessage()]);
    }

    public function onPlayerChangeSkin(PlayerChangeSkinEvent $e):void{
        if($e->isCancelled()) return;
        $p = $e->getPlayer();
        $face = $this->pl->getNative()->extractSkinFaceBase64($e->getNewSkin()->getSkinData());
        if($face !== null) $this->pl->getClient()->sendJson("player.face", ["eid" => $p->getId(), "pixelArray" => $face]);
    }

    public function onEntityTeleport(EntityTeleportEvent $e):void{
        if($e->isCancelled()) return;
        $ent = $e->getEntity();
        if(!($ent instanceof Player)) return;
        $to = $e->getTo();
        $this->pl->getClient()->sendJson("entity.position", ["eid" => $ent->getId(), "world" => $to->getWorld()->getFolderName(), "position" => ["x" => round($to->getX(), 2), "y" => round($to->getY(), 2), "z" => round($to->getZ(), 2), "yaw" => round($ent->getLocation()->getYaw(), 1)]]);
    }
}
