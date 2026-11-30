<?php
declare(strict_types=1);

// Execute the actual PHP entry points locally, including their response codes.
function request(string $endpoint, string $method, array $query, int $code): mixed
{
    $script = '$_SERVER["REQUEST_METHOD"]=$argv[1]; $_GET=json_decode($argv[2], true);'
        . 'ob_start(); require $argv[3]; $body=ob_get_clean();'
        . 'echo json_encode([http_response_code() ?: 200,json_decode($body,true,512,JSON_THROW_ON_ERROR)]);';
    $args = [PHP_BINARY, '-r', $script, $method, json_encode($query), dirname(__DIR__) . "/public/$endpoint.php"];
    $cmd = implode(' ', array_map('escapeshellarg', $args));
    exec($cmd, $out, $status);
    if ($status !== 0) throw new RuntimeException("PHP failed for $endpoint");
    [$actual, $body] = json_decode(implode("\n",$out),true,512,JSON_THROW_ON_ERROR);
    if ($actual !== $code) throw new RuntimeException("$method $endpoint returned $actual; expected $code");
    return $body;
}
foreach (['history','status'] as $endpoint) {
    foreach (['POST','PUT','DELETE','PATCH'] as $method) request($endpoint,$method,[],405);
}
request('status','GET',['action'=>'set'],400);
request('status','GET',[],200);
foreach ([[],['range'=>'bad'],['range'=>['24h']],['range'=>'1h','action'=>'set']] as $q) request('history','GET',$q,400);
foreach (['1h','24h'] as $range) request('history','GET',['range'=>$range],200);
echo "PASS GET-only status and history entry points, valid ranges and query rejection\n";
