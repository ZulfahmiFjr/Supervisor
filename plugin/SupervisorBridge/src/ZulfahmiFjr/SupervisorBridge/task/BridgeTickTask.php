<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\task;

use pocketmine\scheduler\Task;
use ZulfahmiFjr\SupervisorBridge\Main;

class BridgeTickTask extends Task{

    private int $tickCount = 0;

    public function __construct(private Main $pl){
    }

    public function onRun():void{
        $this->tickCount++;
        $client = $this->pl->getClient();
        $poll = $client->poll();
        if($poll["connected"]) $this->pl->onWsConnected();
        if($poll["disconnected"]) $this->pl->onWsDisconnected();
        foreach($poll["messages"] as $frame){
            if($frame["opcode"] === 0x01) $this->pl->handleIncomingJson($frame["payload"]);
        }
        if(!$this->pl->isAuthed()) return;
        $this->pl->flushLogs();
        $this->pl->flushChunks();
        if(($this->tickCount % $this->pl->getPlayerPosTicks()) === 0) $this->pl->broadcastPlayerPositions();
        if(($this->tickCount % $this->pl->getInfoTicks()) === 0) $this->pl->broadcastServerInfo();
    }
}
