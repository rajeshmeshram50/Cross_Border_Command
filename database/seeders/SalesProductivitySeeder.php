<?php

namespace Database\Seeders;

use App\Models\Employee;
use App\Models\SalesMeeting;
use App\Models\SalesReminder;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Sample data for the Sales Meeting Planner (sales_meetings) and the sales reminders.
 *
 * Meetings are seeded WITHOUT an opportunity ID: the "With Opportunity ID" flow is paused in the UI.
 * Set WITH_OPPORTUNITY to true (or call seedForUser($user, true)) to link each meeting to a lead's
 * opp_code once that flow is switched back on; nothing else changes.
 *
 *   php artisan db:seed --class=SalesProductivitySeeder                         (the busiest client's first user)
 *   SALES_SEED_USER_ID=13 php artisan db:seed --class=SalesProductivitySeeder   (one user, by id)
 *
 * Each part is skipped when that user's client + branch already has rows, so it never duplicates.
 */
class SalesProductivitySeeder extends Seeder
{
    /** Link the seeded meetings to leads' opportunity IDs. Off while the opportunity flow is paused. */
    public const WITH_OPPORTUNITY = false;

    public function run(): void
    {
        $user = ($id = (int) env('SALES_SEED_USER_ID')) ? User::find($id) : $this->defaultUser();

        if (!$user || !$user->client_id) {
            $this->command?->warn('SalesProductivitySeeder: no tenant-scoped user found — skipping.');
            return;
        }

        $this->seedForUser($user);
    }

    public function seedForUser(User $user, bool $withOpportunity = self::WITH_OPPORTUNITY): void
    {
        $this->seedMeetings($user, $withOpportunity);
        $this->seedReminders($user);
    }

    private function defaultUser(): ?User
    {
        $topClientId = DB::table('leads')
            ->whereNotNull('client_id')
            ->select('client_id', DB::raw('count(*) as c'))
            ->groupBy('client_id')
            ->orderByDesc('c')
            ->value('client_id');

        $user = $topClientId ? User::where('client_id', $topClientId)->orderBy('id')->first() : null;
        return $user ?? User::whereNotNull('client_id')->orderBy('id')->first();
    }

    private function employeeId(User $user): ?int
    {
        return Employee::where('client_id', $user->client_id)
            ->when($user->branch_id, fn ($q) => $q->where('branch_id', $user->branch_id))
            ->orderBy('id')->value('id')
            ?? Employee::where('client_id', $user->client_id)->orderBy('id')->value('id');
    }

    /** Rows in the user's client + branch (branch null = client-level rows). */
    private function scoped($query, User $user)
    {
        return $query->where('client_id', $user->client_id)
            ->when($user->branch_id === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $user->branch_id));
    }

    /* ── Meetings ───────────────────────────────────────────────────────── */

    private function seedMeetings(User $user, bool $withOpportunity): void
    {
        if ($this->scoped(SalesMeeting::query(), $user)->exists()) {
            $this->command?->info("SalesProductivitySeeder: client {$user->client_id} branch " . ($user->branch_id ?? 'null') . ' already has meetings — skipping meetings.');
            return;
        }

        $today = Carbon::today();
        $empId = $this->employeeId($user);
        $opps  = $withOpportunity ? $this->opportunities($user) : [];
        $next  = ['virtual' => $this->lastCodeNumber($user, 'VM-'), 'physical' => $this->lastCodeNumber($user, 'PM-')];
        $by    = $user->name ?: 'Sales Team';

        $specs = array_merge($this->virtualSpecs(), $this->physicalSpecs());

        foreach ($specs as $i => $s) {
            $date = $today->copy()->addDays($s['off']);
            $opp  = $opps ? $opps[$i % count($opps)] : null;
            $code = ($s['type'] === 'physical' ? 'PM-' : 'VM-') . str_pad((string) ++$next[$s['type']], 3, '0', STR_PAD_LEFT);

            $row = new SalesMeeting([
                'client_id'          => $user->client_id,
                'branch_id'          => $user->branch_id,
                'created_by_user_id' => $user->id,
                'employee_id'        => $empId,
                'code'               => $code,
                'opp_id'             => $opp?->opp_code,
                'opp_date'           => $opp ? Carbon::parse($opp->created_at)->toDateString() : null,
                // With an opportunity the customer is the lead's company; without one it carries the person, as the UI sends it.
                'customer'           => $opp?->sender_company ?: $s['person'],
                'person_name'        => $s['person'],
                'email'              => $s['email'],
                'contact'            => $s['phone'],
                'platform'           => $s['platform'],
                'date'               => $date->toDateString(),
                'start_time'         => $s['start'],
                'end_time'           => $s['end'],
                'link'               => $s['type'] === 'virtual' ? $s['place'] : null,
                'venue'              => $s['type'] === 'physical' ? $s['place'] : null,
                'agenda'             => $s['agenda'],
                'status'             => $s['status'],
                'type'               => $s['type'],
            ]);

            // Created a few days before the meeting (never in the future), so "newest first" reads naturally.
            $created = $date->copy()->subDays(4)->setTimeFromTimeString($s['start'])->subMinutes($i);
            $row->created_at = $created->isFuture() ? now()->subMinutes(count($specs) - $i) : $created;

            if ($s['status'] === SalesMeeting::STATUS_DONE) {
                $row->outcome = $s['outcome'] ?? null;
                $row->done_at = $date->copy()->setTimeFromTimeString($s['end'])->addMinutes(10);
            } elseif ($s['status'] === SalesMeeting::STATUS_CANCELLED) {
                [$reason, $note] = $s['cancel'];
                $row->cancel_reason = $reason;
                $row->cancel_note   = $note;
                $row->cancelled_at  = min($date->copy()->setTimeFromTimeString($s['start'])->subDay(), now());
                $row->cancelled_by  = $by;
            } elseif ($s['status'] === SalesMeeting::STATUS_POSTPONED) {
                $row->history = array_map(fn (array $p) => [
                    'from_date'  => $today->copy()->addDays($p['from_off'])->toDateString(),
                    'from_start' => $p['from_start'],
                    'from_end'   => $p['from_end'],
                    'to_date'    => $today->copy()->addDays($p['to_off'] ?? $s['off'])->toDateString(),
                    'to_start'   => $p['to_start'] ?? $s['start'],
                    'to_end'     => $p['to_end'] ?? $s['end'],
                    'reason'     => $p['reason'],
                    'note'       => $p['note'] ?? null,
                    'at'         => min($today->copy()->addDays($p['from_off'])->setTimeFromTimeString($p['from_start'])->subDay(), now())->toIso8601String(),
                    'by'         => $by,
                ], $s['postponed']);
                $row->postponed_count = count($s['postponed']);
            }

            $row->save();
        }

        $this->command?->info('SalesProductivitySeeder: seeded ' . count($specs) . " meetings for user {$user->id} (client {$user->client_id})" . ($opps ? ' with opportunity IDs.' : ' without opportunity IDs.'));
    }

    /** The highest number already used for a code prefix in this client + branch (deleted rows included). */
    private function lastCodeNumber(User $user, string $prefix): int
    {
        $max = 0;
        foreach ($this->scoped(SalesMeeting::withTrashed(), $user)->where('code', 'like', $prefix . '%')->pluck('code') as $code) {
            if (preg_match('/^' . preg_quote($prefix, '/') . '(\d+)$/', $code, $m)) $max = max($max, (int) $m[1]);
        }
        return $max;
    }

    /** The client's latest leads: opportunity ID, company and date (only used when the opportunity flow is on). */
    private function opportunities(User $user): array
    {
        return DB::table('leads')
            ->where('client_id', $user->client_id)
            ->whereNotNull('opp_code')->where('opp_code', '!=', '')
            ->orderByDesc('id')->limit(12)
            ->get(['opp_code', 'sender_company', 'created_at'])->all();
    }

    /**
     * Virtual meetings. off = days from today. Platforms are the UI's list; one slot per day, so nothing overlaps.
     */
    private function virtualSpecs(): array
    {
        $v = fn (array $s) => ['type' => 'virtual'] + $s;
        return [
            $v(['off' => -12, 'start' => '10:00', 'end' => '11:00', 'status' => 'Done', 'platform' => 'Zoom', 'place' => 'https://zoom.us/j/8452103371',
                'person' => 'Faisal Al Harbi', 'email' => 'faisal.harbi@alnoortrading.ae', 'phone' => '+971 50 412 7789',
                'agenda' => 'Basmati rice price negotiation and packing confirmation for the January lot',
                'outcome' => 'Price agreed at the revised rate. Buyer confirmed 25 kg PP bags with private label. PI to be shared this week.']),
            $v(['off' => -9, 'start' => '15:00', 'end' => '15:45', 'status' => 'Done', 'platform' => 'Microsoft Teams', 'place' => 'https://teams.microsoft.com/l/meetup-join/nairobi-pharma-review',
                'person' => 'Grace Wanjiru', 'email' => 'grace.w@nairobipharma.co.ke', 'phone' => '+254 712 345 678',
                'agenda' => 'Revised quotation walkthrough and COA requirements',
                'outcome' => 'Customer accepted the revised quotation. COA format shared, they will confirm the testing lab by Friday.']),
            $v(['off' => -6, 'start' => '11:30', 'end' => '12:15', 'status' => 'Cancelled', 'platform' => 'Google Meet', 'place' => 'https://meet.google.com/kqv-ywzr-tmd',
                'person' => 'Daniel Brooks', 'email' => 'd.brooks@gardenstate-imports.com', 'phone' => '+1 973 555 0142',
                'agenda' => 'Clarify private label MOQ and carton packaging',
                'cancel' => ['Requirement already fulfilled', null]]),
            $v(['off' => -4, 'start' => '09:30', 'end' => '10:15', 'status' => 'Done', 'platform' => 'Webex', 'place' => 'https://acme.webex.com/meet/rotterdam-spice',
                'person' => 'Pieter van Dijk', 'email' => 'pieter@rotterdamspice.nl', 'phone' => '+31 6 1234 5678',
                'agenda' => 'EU MRL compliance and pesticide residue reports for turmeric',
                'outcome' => 'Shared latest residue reports. Buyer needs one more lab test for ethylene oxide before the order.']),
            $v(['off' => -2, 'start' => '16:00', 'end' => '16:30', 'status' => 'In Progress', 'platform' => 'WhatsApp Video', 'place' => 'https://wa.me/971501234567',
                'person' => 'Omar Siddiqui', 'email' => 'omar@gulfstarfoods.com', 'phone' => '+971 50 123 4567',
                'agenda' => 'Follow up on the sample feedback for frozen okra']),
            $v(['off' => -1, 'start' => '14:00', 'end' => '14:45', 'status' => 'Done', 'platform' => 'Skype', 'place' => 'https://join.skype.com/hT9kLmQ2xYzA',
                'person' => 'Anna Kowalska', 'email' => 'a.kowalska@baltic-agro.pl', 'phone' => '+48 601 234 567',
                'agenda' => 'Shipping schedule and container booking for the sesame order',
                'outcome' => null]),
            $v(['off' => 0, 'start' => '17:30', 'end' => '18:15', 'status' => 'In Progress', 'platform' => 'Google Meet', 'place' => 'https://meet.google.com/abc-defg-hij',
                'person' => 'Rahul Mehta', 'email' => 'rahul.mehta@harbourtextiles.in', 'phone' => '+91 98200 45120',
                'agenda' => 'PI review for the cotton poplin order']),
            $v(['off' => 1, 'start' => '11:00', 'end' => '12:00', 'status' => 'In Progress', 'platform' => 'Zoom', 'place' => 'https://zoom.us/j/9123456780',
                'person' => 'Tan Wei Ming', 'email' => 'weiming.tan@lioncityprovisions.sg', 'phone' => '+65 9123 4567',
                'agenda' => 'Reefer booking and frozen mackerel specification']),
            $v(['off' => 3, 'start' => '10:30', 'end' => '11:15', 'status' => 'Postponed', 'platform' => 'Microsoft Teams', 'place' => 'https://teams.microsoft.com/l/meetup-join/kenya-tea-terms',
                'person' => 'Peter Otieno', 'email' => 'p.otieno@kenyateaimports.co.ke', 'phone' => '+254 722 987 654',
                'agenda' => 'Payment terms and LC draft discussion',
                'postponed' => [['from_off' => 1, 'from_start' => '10:30', 'from_end' => '11:15', 'reason' => 'Customer requested reschedule', 'note' => 'Their finance head is travelling this week.']]]),
            $v(['off' => 4, 'start' => '15:30', 'end' => '16:00', 'status' => 'In Progress', 'platform' => 'Webex', 'place' => 'https://acme.webex.com/meet/euro-foods-q1',
                'person' => 'Sophie Laurent', 'email' => 'sophie.laurent@eurofoods.fr', 'phone' => '+33 6 12 34 56 78',
                'agenda' => 'Quarterly volume forecast and price validity']),
            $v(['off' => 6, 'start' => '12:00', 'end' => '12:45', 'status' => 'Postponed', 'platform' => 'Zoom', 'place' => 'https://zoom.us/j/7712340098',
                'person' => 'Ahmed Al Mansoori', 'email' => 'ahmed@desertpearl.ae', 'phone' => '+971 55 765 4321',
                'agenda' => 'Halal certificate renewal and label approval',
                'postponed' => [
                    ['from_off' => 0, 'from_start' => '09:00', 'from_end' => '09:45', 'to_off' => 2, 'to_start' => '09:00', 'to_end' => '09:45', 'reason' => 'Awaiting documents or information', 'note' => 'Waiting for the renewed halal certificate.'],
                    ['from_off' => 2, 'from_start' => '09:00', 'from_end' => '09:45', 'reason' => 'Our team member unavailable', 'note' => null],
                ]]),
            $v(['off' => 8, 'start' => '09:00', 'end' => '09:30', 'status' => 'Cancelled', 'platform' => 'Google Meet', 'place' => 'https://meet.google.com/pqr-stuv-wxy',
                'person' => 'Liam O Connor', 'email' => 'liam@dublinfinefoods.ie', 'phone' => '+353 87 123 4567',
                'agenda' => 'Introductory call for the cashew range',
                'cancel' => ['Other', 'Buyer has paused new suppliers until next quarter.']]),
            $v(['off' => 10, 'start' => '14:30', 'end' => '15:30', 'status' => 'In Progress', 'platform' => 'Microsoft Teams', 'place' => 'https://teams.microsoft.com/l/meetup-join/nordic-seafood',
                'person' => 'Erik Johansson', 'email' => 'erik.j@nordicseafood.se', 'phone' => '+46 70 123 45 67',
                'agenda' => 'Annual contract renewal for frozen shrimp']),
            $v(['off' => 14, 'start' => '11:00', 'end' => '11:30', 'status' => 'In Progress', 'platform' => 'Skype', 'place' => 'https://join.skype.com/pQ4rSt7uVwXy',
                'person' => 'Maria Fernandes', 'email' => 'maria.f@lisbontrading.pt', 'phone' => '+351 912 345 678',
                'agenda' => 'Product catalogue walkthrough for pulses and spices']),
        ];
    }

    /**
     * Physical meetings. Meeting types are the UI's list; each venue and slot is unique, so the venue check never trips.
     */
    private function physicalSpecs(): array
    {
        $p = fn (array $s) => ['type' => 'physical'] + $s;
        return [
            $p(['off' => -10, 'start' => '11:00', 'end' => '12:30', 'status' => 'Done', 'platform' => 'Site / Factory Visit', 'place' => 'Shree Balaji Foods, Plot 14, MIDC Taloja, Navi Mumbai',
                'person' => 'Suresh Agarwal', 'email' => 'suresh@shreebalajifoods.in', 'phone' => '+91 98765 43210',
                'agenda' => 'Turmeric sample review and delivery schedule',
                'outcome' => 'Samples approved. First dispatch of 5 MT planned for the 15th, quality team to visit again before loading.']),
            $p(['off' => -7, 'start' => '15:00', 'end' => '16:00', 'status' => 'Done', 'platform' => 'Client Office Visit', 'place' => 'Ahmedabad Textile Traders, 3rd Floor, Ashram Road, Ahmedabad',
                'person' => 'Nikhil Shah', 'email' => 'nikhil.shah@att-llp.in', 'phone' => '+91 99250 11223',
                'agenda' => 'Cotton bale quality inspection and grading',
                'outcome' => 'Grading accepted for 80 percent of the lot. Remaining bales to be re-pressed.']),
            $p(['off' => -5, 'start' => '10:00', 'end' => '11:00', 'status' => 'Cancelled', 'platform' => 'Our Office Meeting', 'place' => 'Head Office, Conference Room 2, Andheri East, Mumbai',
                'person' => 'Khalid Al Rashid', 'email' => 'khalid@alrashidtrading.sa', 'phone' => '+966 50 123 4567',
                'agenda' => 'Buyer visit for the spice range',
                'cancel' => ['Customer not reachable', 'No reply on phone or email after two follow-ups.']]),
            $p(['off' => -3, 'start' => '13:00', 'end' => '14:30', 'status' => 'In Progress', 'platform' => 'Business Lunch / Dinner', 'place' => 'The Table, Colaba, Mumbai',
                'person' => 'James Whitaker', 'email' => 'j.whitaker@britishfoodimports.co.uk', 'phone' => '+44 7700 900123',
                'agenda' => 'Relationship lunch and new product discussion']),
            $p(['off' => -1, 'start' => '10:30', 'end' => '12:00', 'status' => 'Done', 'platform' => 'Product Demo', 'place' => 'Demo Kitchen, Head Office, Andheri East, Mumbai',
                'person' => 'Priya Nair', 'email' => 'priya.nair@freshbasket.in', 'phone' => '+91 98450 67890',
                'agenda' => 'Ready-to-cook range tasting and packaging demo',
                'outcome' => 'Buyer liked the biryani and curry kits. Asked for a trial order quote for 2 SKUs.']),
            $p(['off' => 0, 'start' => '16:00', 'end' => '17:00', 'status' => 'In Progress', 'platform' => 'Negotiation Meeting', 'place' => 'Hotel Trident, Business Centre, Nariman Point, Mumbai',
                'person' => 'Hassan Qureshi', 'email' => 'hassan@qureshiexports.com', 'phone' => '+91 98201 33445',
                'agenda' => 'Final price negotiation for the annual rice contract']),
            $p(['off' => 2, 'start' => '11:00', 'end' => '13:00', 'status' => 'In Progress', 'platform' => 'Site / Factory Visit', 'place' => 'Green Valley Agro, Gat No 221, Chakan, Pune',
                'person' => 'Vikram Deshmukh', 'email' => 'vikram@greenvalleyagro.in', 'phone' => '+91 97300 12345',
                'agenda' => 'Supplier audit and capacity check for dehydrated onion']),
            $p(['off' => 5, 'start' => '10:00', 'end' => '18:00', 'status' => 'In Progress', 'platform' => 'Trade Show / Exhibition', 'place' => 'Gulfood, Hall 4 Stand B12, Dubai World Trade Centre',
                'person' => 'Yusuf Rahman', 'email' => 'yusuf@emiratesfoodhub.ae', 'phone' => '+971 52 234 5678',
                'agenda' => 'Meet buyers at the stand and collect enquiries']),
            $p(['off' => 7, 'start' => '14:00', 'end' => '15:00', 'status' => 'Postponed', 'platform' => 'Client Office Visit', 'place' => 'Bharat Agro Traders, Market Yard, Gultekdi, Pune',
                'person' => 'Anil Kulkarni', 'email' => 'anil.k@bharatagro.in', 'phone' => '+91 98220 55667',
                'agenda' => 'Credit terms review and pending payment follow up',
                'postponed' => [['from_off' => 2, 'from_start' => '15:00', 'from_end' => '16:00', 'reason' => 'Public holiday / local event', 'note' => 'Market yard closed for the local festival.']]]),
            $p(['off' => 9, 'start' => '11:30', 'end' => '12:30', 'status' => 'In Progress', 'platform' => 'Our Office Meeting', 'place' => 'Head Office, Board Room, Andheri East, Mumbai',
                'person' => 'Chen Li', 'email' => 'chen.li@shanghaiimports.cn', 'phone' => '+86 138 0013 8000',
                'agenda' => 'Visiting buyer meeting for sesame and groundnut']),
            $p(['off' => 12, 'start' => '10:00', 'end' => '11:00', 'status' => 'Cancelled', 'platform' => 'Client Office Visit', 'place' => 'Coastal Seafoods, Harbour Road, Kochi',
                'person' => 'Joseph Mathew', 'email' => 'joseph@coastalseafoods.in', 'phone' => '+91 94470 12345',
                'agenda' => 'Plant visit for the frozen squid order',
                'cancel' => ['Duplicate meeting scheduled', null]]),
            $p(['off' => 15, 'start' => '15:00', 'end' => '16:30', 'status' => 'In Progress', 'platform' => 'Negotiation Meeting', 'place' => 'Taj Lands End, Bandra West, Mumbai',
                'person' => 'Rohit Bansal', 'email' => 'rohit.bansal@northstartrading.in', 'phone' => '+91 98111 22233',
                'agenda' => 'Distributor margin and territory agreement']),
        ];
    }

    /* ── Reminders (unchanged sample set) ───────────────────────────────── */

    private function seedReminders(User $user): void
    {
        if ($this->scoped(SalesReminder::query(), $user)->exists()) {
            $this->command?->info("SalesProductivitySeeder: client {$user->client_id} already has reminders — skipping reminders.");
            return;
        }

        $today = Carbon::today();
        $empId = $this->employeeId($user);
        $specs = [
            ['off' => 0,  'subject' => 'Send updated quotation',    'tat' => '24 Hours', 'status' => 'In Progress', 'remark' => 'Awaiting buyer confirmation'],
            ['off' => 0,  'subject' => 'Chase signed PI',           'tat' => '48 Hours', 'status' => 'In Progress', 'remark' => 'PI shared last week'],
            ['off' => 0,  'subject' => 'Share product catalogue',   'tat' => '24 Hours', 'status' => 'Done',        'remark' => 'Catalogue emailed'],
            ['off' => -1, 'subject' => 'Payment follow-up',         'tat' => '1 Week',   'status' => 'In Progress', 'remark' => 'Advance pending'],
            ['off' => 1,  'subject' => 'Confirm shipment schedule', 'tat' => '48 Hours', 'status' => 'In Progress', 'remark' => null],
            ['off' => 2,  'subject' => 'Collect KYC documents',     'tat' => '1 Week',   'status' => 'Done',        'remark' => 'Received via email'],
            ['off' => 3,  'subject' => 'Re-share revised T&C',      'tat' => '24 Hours', 'status' => 'In Progress', 'remark' => 'Legal reviewing'],
            ['off' => 5,  'subject' => 'Schedule sample dispatch',  'tat' => '48 Hours', 'status' => 'In Progress', 'remark' => null],
        ];

        foreach ($specs as $r) {
            SalesReminder::create([
                'client_id'          => $user->client_id,
                'branch_id'          => $user->branch_id,
                'created_by_user_id' => $user->id,
                'employee_id'        => $empId,
                'opp_id'             => null,
                'opp_date'           => null,
                'subject'            => $r['subject'],
                'set_date'           => $today->copy()->addDays($r['off'])->toDateString(),
                'tat'                => $r['tat'],
                'remark'             => $r['remark'],
                'status'             => $r['status'],
            ]);
        }

        $this->command?->info('SalesProductivitySeeder: seeded ' . count($specs) . " reminders for user {$user->id}.");
    }
}
