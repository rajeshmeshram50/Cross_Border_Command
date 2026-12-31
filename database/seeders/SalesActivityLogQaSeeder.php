<?php

namespace Database\Seeders;

use App\Models\User;
use App\Support\SalesActivity;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * QA data for Sales Matrix → Activity Logs: every action, module and severity, spread over
 * today, yesterday, the last 7 and 30 days and older, by the given user and by teammates.
 *
 *   SALES_SEED_USER_ID=13 php artisan db:seed --class=SalesActivityLogQaSeeder
 *
 * Re-runnable: QA rows are marked by a "qa:" source_key and replaced on every run.
 * Remove them with:  SALES_SEED_USER_ID=13 SALES_QA_CLEAN=1 php artisan db:seed --class=SalesActivityLogQaSeeder
 */
class SalesActivityLogQaSeeder extends Seeder
{
    private const MARK = 'qa:';

    /** Teammates are names only (no user_id), so no real user gets events they did not do. */
    private const TEAM = [
        ['Priya Sharma', 'Sales Manager'], ['Rohit Verma', 'Sales Executive'], ['Neha Patel', 'Key Account Mgr'],
        ['Amit Singh', 'Sales Executive'], ['Kavya Menon', 'Export Executive'],
    ];

    /** code, company, country, buyer, product */
    private const OPPS = [
        ['OPP-9024', 'MediCare Plus Distributors', 'India', 'Rahul Mehta', 'Surgical Gloves'],
        ['OPP-9023', 'Gulf Star Trading LLC', 'United Arab Emirates', 'Omar Khalid', 'Basmati Rice'],
        ['OPP-9022', 'Al Noor Medical Supplies', 'Saudi Arabia', 'Faisal Al Harbi', 'Infusion Sets'],
        ['OPP-9021', 'Apex Retail Mart Pvt Ltd', 'India', 'Aarti Joshi', 'Face Masks'],
    ];

    /** action => detail. Together with PARTY this is every action the page knows. */
    private const STORY = [
        'meet'     => 'Virtual meeting with {buyer} to review the requirement',
        'remark'   => 'Customer asked for a faster dispatch slot',
        'remind'   => 'Follow up with {buyer} on the pending confirmation',
        'meetdone' => 'Requirement walkthrough completed with {buyer}',
        'reprice'  => 'Revised after the customer’s volume commitment',
        'pisign'   => 'All signatures received',
        'pisent'   => 'PI/26-27/{no} · customer & consignee signatories',
        'pi'       => 'QT/26-27/{no} → PI/26-27/{no}',
        'qtnsent'  => 'QT/26-27/{no} · emailed to {buyer}',
        'qtn'      => 'QT/26-27/{no} · Export · USD',
        'meetpp'   => 'Moved by 2 days at the customer’s request',
        'price'    => 'Indicative price shared with {buyer}',
        'srcq'     => 'Supplier quote received for {product}',
        'src'      => '{product} · availability check with approved suppliers',
        'product'  => '{product}',
        'clar'     => 'Payment terms, advance percentage and credit period are still under discussion',
        'qual'     => 'Customer has confirmed the budget for this purchase and funds are allocated',
        'key'      => 'High-value lead · priority follow-up',
        'owner'    => 'From Rohit Verma to Neha Patel',
        'assign'   => 'To Rohit Verma',
        'lead'     => 'Export · IndiaMART · {product}',
    ];

    /** One closing event for each opportunity. */
    private const OUTCOMES = [['won', 'Handed over to order processing'], ['pidecl', 'Declined by the customer'],
        ['disq', 'Customer could not be reached after repeated follow-ups'], ['lost', 'Closed after disqualification'],
        ['meetcx', 'Customer confirmed the order with an existing supplier']];

    private const PARTY = [
        'kyc'     => 'Trade Licence · {name}',
        'custupd' => 'Contact person updated',
        'noncomp' => 'Standard documents incomplete or expired',
        'cnupd'   => 'Delivery address & contact details verified',
        'cnmap'   => 'Mapped to C-901 · same party as customer',
        'cnadd'   => 'India',
        'custadd' => 'India',
    ];

    public function run(): void
    {
        if (app()->environment('production')) {
            $this->command?->error('SalesActivityLogQaSeeder: QA data is not for production.');
            return;
        }
        $user = User::find((int) env('SALES_SEED_USER_ID'));
        if (!$user || !$user->client_id) {
            $this->command?->warn('SalesActivityLogQaSeeder: set SALES_SEED_USER_ID to a tenant-scoped user.');
            return;
        }

        // The model is append-only on purpose; QA rows are removed through the query builder.
        $removed = DB::table('sales_activity_logs')->where('client_id', $user->client_id)
            ->where('source_key', 'like', self::MARK . '%')->delete();
        if (env('SALES_QA_CLEAN')) {
            $this->command?->info("SalesActivityLogQaSeeder: removed {$removed} QA events.");
            return;
        }

        $rows = [];
        $add = function (string $action, string $detail, float $hoursAgo, array $record, array $values) use (&$rows, $user) {
            $n = count($rows);
            $byBuyer = in_array($action, ['pisign', 'pidecl'], true);
            $mine = !$byBuyer && $n % 4 === 0;
            [$name, $role] = $byBuyer ? [$values['buyer'], 'Customer'] : self::TEAM[$n % count(self::TEAM)];
            [$type, $code, $company, $country] = $record;
            $row = SalesActivity::buildRow($mine ? $user : null, $action, [
                'client_id' => $user->client_id, 'branch_id' => $user->branch_id,
                'record_type' => $type, 'record_code' => $code, 'record_name' => $company, 'country' => $country,
                'detail' => strtr($detail, array_combine(array_map(fn ($k) => "{{$k}}", array_keys($values)), $values)),
                'source_key' => self::MARK . "{$user->client_id}:{$n}",
                'at' => now()->subSeconds((int) round($hoursAgo * 3600) + ($n * 1037) % 3000),
            ] + ($mine ? [] : ['actor_name' => $name, 'actor_role' => $role]));
            $rows[] = SalesActivity::encodeJson($row);
        };

        foreach (self::OPPS as $i => [$code, $company, $country, $buyer, $product]) {
            $values = ['buyer' => $buyer, 'product' => $product, 'no' => str_pad((string) (41 - $i), 4, '0', STR_PAD_LEFT)];
            $record = ['lead', $code, $company, $country];
            $j = 0;
            foreach (self::STORY as $action => $detail) $add($action, $detail, 0.2 + $i * 5 + 9 * $j++, $record, $values);
        }
        foreach (self::OUTCOMES as $k => [$action, $detail]) {
            [$code, $company, $country, $buyer] = self::OPPS[$k % count(self::OPPS)];
            $add($action, $detail, 3 + $k * 13, ['lead', $code, $company, $country], ['buyer' => $buyer]);
        }
        $j = 0;
        foreach (self::PARTY as $action => $detail) {
            $record = str_starts_with($action, 'cn') ? ['consignee', 'CN-901', 'Apex Central Warehouse', 'India'] : ['customer', 'C-901', 'Apex Retail Mart Pvt Ltd', 'India'];
            $add($action, $detail, 6 + 170 * $j++, $record, ['name' => 'Apex Retail Mart Pvt Ltd']);
        }

        DB::table('sales_activity_logs')->insert($rows);
        $this->command?->info('SalesActivityLogQaSeeder: replaced ' . $removed . ', added ' . count($rows) . ' QA events.');
    }
}
