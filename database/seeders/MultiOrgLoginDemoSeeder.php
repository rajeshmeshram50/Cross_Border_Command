<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * One email, several sign-in accounts — the data the organisation / branch
 * picker on the login screen needs. Idempotent: re-running updates in place.
 */
class MultiOrgLoginDemoSeeder extends Seeder
{
    public const EMAIL    = 'demo.multi@mailinator.com';
    public const PASSWORD = 'Kryptone@123';

    public function run(): void
    {
        $now  = now();
        $hash = Hash::make(self::PASSWORD);

        $client = function (string $org, string $unique, string $city) use ($now) {
            $id = DB::table('clients')->where('org_name', $org)->value('id');
            $data = [
                'org_name' => $org, 'unique_number' => $unique, 'email' => strtolower($unique) . '@mailinator.com',
                'phone' => '9800000000', 'city' => $city, 'state' => 'Maharashtra', 'country' => 'India',
                'org_type' => 'Trading', 'industry' => 'Export', 'plan_id' => 4, 'plan_type' => 'paid',
                'status' => 'active', 'plan_expires_at' => '2027-12-31', 'created_by' => 1, 'updated_at' => $now,
            ];
            if ($id) { DB::table('clients')->where('id', $id)->update($data); return $id; }
            return DB::table('clients')->insertGetId($data + ['created_at' => $now]);
        };

        $branch = function (int $clientId, string $name, string $code, string $city) use ($now) {
            $id = DB::table('branches')->where('client_id', $clientId)->where('name', $name)->value('id');
            $data = [
                'client_id' => $clientId, 'name' => $name, 'code' => $code,
                'email' => strtolower($code) . '@mailinator.com', 'phone' => '9800000001',
                'city' => $city, 'state' => 'Maharashtra', 'country' => 'India',
                'status' => 'active', 'branch_type' => 'company', 'created_by' => 1, 'updated_at' => $now,
            ];
            if ($id) { DB::table('branches')->where('id', $id)->update($data); return $id; }
            return DB::table('branches')->insertGetId($data + ['created_at' => $now]);
        };

        $account = function (?int $clientId, ?int $branchId, string $type, string $name) use ($now, $hash) {
            $id = DB::table('users')->where('email', self::EMAIL)
                ->where('client_id', $clientId)->where('branch_id', $branchId)->value('id');
            $data = [
                'name' => $name, 'email' => self::EMAIL, 'password' => $hash, 'user_type' => $type,
                'client_id' => $clientId, 'branch_id' => $branchId, 'phone' => '9800000002',
                'status' => 'active', 'email_active' => true, 'must_reset_password' => false,
                'deactivated_with_branch' => false, 'updated_at' => $now,
            ];
            if ($id) { DB::table('users')->where('id', $id)->update($data); return $id; }
            return DB::table('users')->insertGetId($data + ['created_at' => $now]);
        };

        // 1 — existing organisation, existing branch.
        $inorbvict = DB::table('clients')->where('org_name', 'like', 'Inorbvict%')->value('id');
        if ($inorbvict) {
            $br = DB::table('branches')->where('client_id', $inorbvict)->where('status', 'active')
                ->orderBy('id')->skip(1)->value('id')
                ?: DB::table('branches')->where('client_id', $inorbvict)->orderBy('id')->value('id');
            if ($br) $account($inorbvict, $br, 'employee', 'Demo Multi User');
        }

        // 2 / 3 — new organisations, branch-level accounts.
        $nova  = $client('NovaTech Solutions', 'DEMONOVA0001', 'Kolhapur');
        $account($nova, $branch($nova, 'Kolhapur Head Office', 'NOVA-HO', 'Kolhapur'), 'branch_user', 'Demo Multi User');

        $nexus = $client('Nexus Enterprises', 'DEMONEXUS0001', 'Pune');
        $account($nexus, $branch($nexus, 'Pune Manufacturing Branch', 'NEXUS-PN', 'Pune'), 'branch_user', 'Demo Multi User');

        // 4 — organisation-level account (shows as "Organization account").
        $orbit = $client('Orbit Exports LLP', 'DEMOORBIT0001', 'Mumbai');
        $account($orbit, $branch($orbit, 'Orbit Exports — Head Office', 'ORBIT-HO', 'Mumbai'), 'client_admin', 'Demo Multi Admin');

        $this->command?->info('Login: ' . self::EMAIL . ' / ' . self::PASSWORD);
    }
}
