<?php
declare(strict_types=1);
function controlRequest(array $server, int $expected): void {
    $script = '$_SERVER=json_decode($argv[1],true);$_GET=[];ob_start();require $argv[2];';
    // The entry point exits on rejection, so capture the response code at shutdown.
    $script = 'register_shutdown_function(function(){fwrite(STDERR,(string)http_response_code());});' . $script;
    $pipes = [];
    $process = proc_open([PHP_BINARY,'-r',$script,json_encode($server),dirname(__DIR__).'/public/control.php'], [['pipe','r'],['pipe','w'],['pipe','w']], $pipes);
    fclose($pipes[0]);
    $body = stream_get_contents($pipes[1]); fclose($pipes[1]);
    $code = stream_get_contents($pipes[2]); fclose($pipes[2]);
    if (proc_close($process) !== 0 || (int)$code !== $expected) throw new RuntimeException("Unexpected response: $code $body");
}
controlRequest(['REQUEST_METHOD'=>'GET'],401);
controlRequest(['REQUEST_METHOD'=>'DELETE','REMOTE_USER'=>'admin'],405);
controlRequest(['REQUEST_METHOD'=>'POST','REMOTE_USER'=>'admin','HTTP_HOST'=>'nas'],403);
controlRequest(['REQUEST_METHOD'=>'POST','REMOTE_USER'=>'admin','HTTP_HOST'=>'nas','HTTP_ORIGIN'=>'https://evil','HTTP_X_UGREEN_CONTROL'=>'1'],403);
controlRequest(['REQUEST_METHOD'=>'POST','REMOTE_USER'=>'admin','HTTP_HOST'=>'nas','HTTP_ORIGIN'=>'https://nas','HTTP_X_UGREEN_CONTROL'=>'1','CONTENT_TYPE'=>'text/plain'],415);
controlRequest(['REQUEST_METHOD'=>'GET','REMOTE_USER'=>'admin'],503);
echo "PASS administration authentication, method, origin, content-type and unavailable-service rejection\n";
