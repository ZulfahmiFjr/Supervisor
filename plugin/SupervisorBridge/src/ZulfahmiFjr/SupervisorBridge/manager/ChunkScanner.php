<?php

declare(strict_types=1);

namespace ZulfahmiFjr\SupervisorBridge\manager;

use Generator;
use pocketmine\block\Air;
use pocketmine\block\RuntimeBlockStateRegistry;
use pocketmine\block\Water;
use pocketmine\world\format\Chunk;
use pocketmine\world\World;
use Throwable;

class ChunkScanner{

    /** @var array<string, array{world:string,cx:int,cz:int}> */
    private array $queue = [];
    /** @var array<string, array{world:World,gen:Generator}> */
    private array $diskIterators = [];
    /** @var array<string, bool> */
    private array $sentCoords = [];
    /** @var array<int, array{id:int,name:string,water:bool,air:bool}> */
    private array $stateCache = [];
    /** @var array<string, int> */
    private array $nameToId = [];
    /** @var array<int, string> */
    private array $pendingPalette = [];
    private int $nextBlockId = 1;
    private int $sentCount = 0;

    public function __construct(private NativeBridge $native, private bool $compress){
    }

    public function enqueue(string $worldName, int $cx, int $cz):void{
        $key = $worldName.":".$cx.":".$cz;
        if(count($this->queue) > 8192 && !isset($this->queue[$key])) return;
        $this->queue[$key] = ["world" => $worldName, "cx" => $cx, "cz" => $cz];
    }

    public function enqueueWorldLoaded(World $w, int $maxRadius = 0):void{
        $name = $w->getFolderName();
        foreach($w->getLoadedChunks() as $hash => $chunk){
            World::getXZ($hash, $cx, $cz);
            $this->enqueue($name, $cx, $cz);
        }
        $this->startDiskScan($w);
    }

    public function startDiskScan(World $w):void{
        $name = $w->getFolderName();
        try{
            $gen = $w->getProvider()->getAllChunks(true);
            $this->diskIterators[$name] = ["world" => $w, "gen" => $gen];
        }catch(Throwable $_){
            unset($this->diskIterators[$name]);
        }
    }

    public function clearDiskScans():void{
        $this->diskIterators = [];
    }

    public function enqueueRadius(World $w, int $worldX, int $worldZ, int $radius):void{
        $name = $w->getFolderName();
        $ccx = $worldX >> 4;
        $ccz = $worldZ >> 4;
        $rad = max(1, min(16, $radius));
        for($dx = -$rad; $dx <= $rad; $dx++){
            for($dz = -$rad; $dz <= $rad; $dz++){
                $cx = $ccx + $dx;
                $cz = $ccz + $dz;
                $key = $name.":".$cx.":".$cz;
                if(isset($this->sentCoords[$key])) continue;
                if($w->isChunkLoaded($cx, $cz)) $this->enqueue($name, $cx, $cz);
            }
        }
    }

    public function resetPaletteSync():void{
        $this->pendingPalette = [];
        $this->sentCoords = [];
        foreach($this->nameToId as $name => $id) $this->pendingPalette[$id] = $name;
    }

    public function getQueueSize():int{
        return count($this->queue);
    }

    public function getSentCount():int{
        return $this->sentCount;
    }

    public function hasActiveDiskScans():bool{
        return count($this->diskIterators) > 0;
    }

    /** @return array{world:string,cx:int,cz:int}|null */
    public function popNext():?array{
        $key = array_key_first($this->queue);
        if($key === null) return null;
        $item = $this->queue[$key];
        unset($this->queue[$key]);
        return $item;
    }

    public function scanAndEncode(World $w, int $cx, int $cz):?string{
        $chunk = $w->getChunk($cx, $cz);
        if($chunk === null){
            try{
                $loaded = $w->getProvider()->loadChunk($cx, $cz);
                if($loaded === null) return null;
                $data = $loaded->getData();
                $chunk = new Chunk($data->getSubChunks(), $data->isPopulated());
            }catch(Throwable $_){
                return null;
            }
        }
        return $this->scanChunkObject($w->getFolderName(), $cx, $cz, $w->getMinY(), $chunk);
    }

    public function scanNextFromDisk():?string{
        while(($wName = array_key_first($this->diskIterators)) !== null){
            $entry = $this->diskIterators[$wName];
            $w = $entry["world"];
            $gen = $entry["gen"];
            try{
                if(!$gen->valid()){
                    unset($this->diskIterators[$wName]);
                    continue;
                }
                $coords = $gen->key();
                $loaded = $gen->current();
                $gen->next();
                if(!is_array($coords) || $loaded === null) continue;
                $cx = (int) $coords[0];
                $cz = (int) $coords[1];
                $data = $loaded->getData();
                $chunk = new Chunk($data->getSubChunks(), $data->isPopulated());
                return $this->scanChunkObject($wName, $cx, $cz, $w->getMinY(), $chunk);
            }catch(Throwable $_){
                unset($this->diskIterators[$wName]);
            }
        }
        return null;
    }

    public function scanChunkObject(string $worldName, int $cx, int $cz, int $minY, Chunk $chunk):?string{
        $ids = array_fill(0, 256, 0);
        $ys = array_fill(0, 256, 0);
        $ds = array_fill(0, 256, 0);
        $registry = RuntimeBlockStateRegistry::getInstance();
        $hasBlock = false;
        for($x = 0; $x < 16; $x++){
            for($z = 0; $z < 16; $z++){
                $topY = $chunk->getHighestBlockAt($x, $z);
                if($topY === null) continue;
                $idx = ($x << 4) | $z;
                $info = $this->resolveState($chunk->getBlockStateId($x, $topY, $z), $registry);
                while($info["air"] && $topY > $minY){
                    $topY--;
                    $info = $this->resolveState($chunk->getBlockStateId($x, $topY, $z), $registry);
                }
                if($info["air"]) continue;
                $hasBlock = true;
                $depth = 0;
                if($info["water"]){
                    for($dy = 1; $dy <= 15; $dy++){
                        $checkY = $topY - $dy;
                        if($checkY < $minY) break;
                        $sub = $this->resolveState($chunk->getBlockStateId($x, $checkY, $z), $registry);
                        if(!$sub["water"]) break;
                        $depth++;
                    }
                }
                $ids[$idx] = $info["id"];
                $ys[$idx] = $topY;
                $ds[$idx] = $depth;
            }
        }
        if(!$hasBlock) return null;
        $palBatch = $this->pendingPalette;
        $this->pendingPalette = [];
        $this->sentCoords[$worldName.":".$cx.":".$cz] = true;
        $this->sentCount++;
        return $this->native->encodeChunkFrame($worldName, $cx, $cz, $ids, $ys, $ds, $palBatch, $this->compress);
    }

    /** @return array{id:int,name:string,water:bool,air:bool} */
    private function resolveState(int $stateId, RuntimeBlockStateRegistry $registry):array{
        if(isset($this->stateCache[$stateId])) return $this->stateCache[$stateId];
        $b = $registry->fromStateId($stateId);
        $rawName = strtolower(str_replace(" ", "_", trim($b->getName())));
        $normName = str_contains($rawName, ":") ? $rawName : "minecraft:".$rawName;
        if(!isset($this->nameToId[$normName])){
            $cid = $this->nextBlockId;
            if($this->nextBlockId < 65535) $this->nextBlockId++;
            $this->nameToId[$normName] = $cid;
            $this->pendingPalette[$cid] = $normName;
        }
        $entry = ["id" => $this->nameToId[$normName], "name" => $normName, "water" => ($b instanceof Water), "air" => ($b instanceof Air)];
        $this->stateCache[$stateId] = $entry;
        return $entry;
    }
}
