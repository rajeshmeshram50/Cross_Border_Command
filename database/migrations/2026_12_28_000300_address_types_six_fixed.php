<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
 * Address Types: the six fixed types of the Add Address & Contact Person form.
 * Adds whichever are missing. "Branch" becomes "Branch Office", and addresses
 * already saved as "Branch" follow it.
 */
return new class extends Migration
{
    private array $fixed = [
        'Registered Office',
        'Billing Address',
        'Shipping / Delivery Address',
        'Warehouse',
        'Branch Office',
        'Factory / Plant',
    ];

    private array $addressColumns = [
        ['customer_addresses', 'type'],
        ['consignee_addresses', 'type'],
        ['vendor_addresses', 'address_type'],
    ];

    public function up(): void
    {
        $now = now();
        $global = fn() => DB::table('master_address_types')->whereNull('client_id')->whereNull('branch_id');
        $find   = fn(string $name) => $global()->whereRaw('LOWER(TRIM(name)) = ?', [strtolower($name)])->first();

        DB::transaction(function () use ($now, $global, $find) {
            // Branch -> Branch Office
            $branch = $find('Branch');
            if ($branch) {
                if ($find('Branch Office')) {
                    DB::table('master_address_types')->where('id', $branch->id)->delete();
                } else {
                    DB::table('master_address_types')->where('id', $branch->id)
                        ->update(['name' => 'Branch Office', 'updated_at' => $now]);
                }
            }
            foreach ($this->addressColumns as [$table, $col]) {
                if (Schema::hasTable($table) && Schema::hasColumn($table, $col)) {
                    DB::table($table)->whereRaw("LOWER(TRIM({$col})) = ?", ['branch'])->update([$col => 'Branch Office']);
                }
            }

            foreach ($this->fixed as $name) {
                $row = $find($name);
                if ($row) {
                    DB::table('master_address_types')->where('id', $row->id)->update([
                        'name'       => $name,
                        'is_system'  => true,
                        'status'     => 'Active',
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table('master_address_types')->insert([
                        'client_id'  => null,
                        'branch_id'  => null,
                        'name'       => $name,
                        'status'     => 'Active',
                        'is_system'  => true,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }
        });

        if (class_exists(\App\Support\MasterBundleCache::class)) {
            \App\Support\MasterBundleCache::bump();
        }
    }

    public function down(): void
    {
    }
};
