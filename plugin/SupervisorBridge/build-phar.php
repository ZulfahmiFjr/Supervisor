<?php

declare(strict_types=1);

$srcDir = __DIR__;
$outPath = $argv[1] ?? sys_get_temp_dir()."/SupervisorBridge.phar";
if(is_file($outPath)) unlink($outPath);
$phar = new Phar($outPath);
$phar->startBuffering();
$includeDirs = ["src", "resources"];
$phar->addFile($srcDir."/plugin.yml", "plugin.yml");
if(is_file($srcDir."/native/supervisor_ffi.h")) $phar->addFile($srcDir."/native/supervisor_ffi.h", "native/supervisor_ffi.h");
foreach($includeDirs as $sub){
    $base = $srcDir."/".$sub;
    if(!is_dir($base)) continue;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($base, FilesystemIterator::SKIP_DOTS));
    foreach($it as $file){
        if(!$file->isFile()) continue;
        $full = $file->getPathname();
        $rel = substr($full, strlen($srcDir) + 1);
        $phar->addFile($full, str_replace("\\", "/", $rel));
    }
}
$phar->setStub('<?php __HALT_COMPILER();');
$phar->stopBuffering();
echo "Built PHAR: ".$outPath." (".filesize($outPath)." bytes)\n";
