<?php

namespace App\Support;

use Illuminate\Database\Connectors\PostgresConnector as BaseConnector;

/**
 * Postgres connector that also gives web requests a statement time-limit.
 *
 * A web request that the browser (or PHP's max_execution_time) gives up on leaves its
 * query running in the database: on dev, abandoned queries ran for hours and slowed
 * everything else. `database.connections.pgsql.web_statement_timeout` (seconds) stops
 * such a query in the database. It is set in the same statement Laravel already sends
 * on every new connection for search_path, so it costs no extra round trip. Console
 * runs (artisan, migrations, queue workers) keep no limit.
 */
class PostgresConnector extends BaseConnector
{
    protected function configureSearchPath($connection, $config)
    {
        $seconds = (int) ($config['web_statement_timeout'] ?? 0);
        if ($seconds <= 0 || PHP_SAPI === 'cli') {
            parent::configureSearchPath($connection, $config);

            return;
        }

        $path = isset($config['search_path']) || isset($config['schema'])
            ? $this->quoteSearchPath($this->parseSearchPath($config['search_path'] ?? $config['schema']))
            : null;
        $sql = 'select set_config(\'statement_timeout\', ?, false)' . ($path !== null ? ', set_config(\'search_path\', ?, false)' : '');
        $connection->prepare($sql)->execute($path !== null ? [($seconds * 1000) . 'ms', $path] : [($seconds * 1000) . 'ms']);
    }
}
