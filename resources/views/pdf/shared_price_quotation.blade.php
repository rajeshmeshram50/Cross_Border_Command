@php
    /* Price-shared quotation. Colours come from $theme (branch theme, default sample teal). */
    $c = $company;
    $num = fn ($n) => number_format((float) $n, 2);
    $qty = fn ($n) => rtrim(rtrim(number_format((float) $n, 3, '.', ','), '0'), '.');
    $bar = fn () => $theme['gradient']
        ? "background-color:{$theme['start']}; background-image:url('{$theme['gradient']}'); background-repeat:repeat-y;"
        : "background-color:{$theme['start']};";
    $kv = [
        'GST No' => $c->gst_no ?? '', 'GST State Code' => $c->gst_state_code ?? '', 'PAN No' => $c->pan_no ?? '',
        'CIN' => $c->cin ?? '', 'IEC' => $c->iec ?? '', 'Drug License' => $c->drug_license ?? '',
        'PCPNDT No' => $c->pcpndt_no ?? '', 'AEO Code' => $c->aeo_code ?? '',
    ];
    $oneStar = array_filter(['File No' => $c->onestartfilename ?? '', 'UDIN No' => $c->onestarudinumber ?? '']);
    $cols = [
        ['Sr. No', 6, 'l'], ['Product', 21, 'l'], ['Segment', 9, 'c'], ['Quantity', 8, 'c'], ['UOM', 6, 'c'],
        ['Product Rate<br>(Without Tax)', 11, 'c'], ['Tax %', 6, 'c'], ['Tax Amount', 10, 'c'],
        ['Product Rate<br>(With Tax)', 10, 'c'], ['Total Product<br>Amount', 13, 'c'],
    ];
@endphp
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <title>{{ $pdf_title }} — {{ $quoteCode }}</title>
    <style>
        @font-face { font-family: 'DM Sans'; font-weight: normal; src: url("{{ public_path('fonts/DMSans-Regular.ttf') }}") format('truetype'); }
        @font-face { font-family: 'DM Sans'; font-weight: bold; src: url("{{ public_path('fonts/DMSans-ExtraBold.ttf') }}") format('truetype'); }
        @page { margin: 34px 32px 40px; }
        * { box-sizing: border-box; }
        body { font-family: 'DM Sans', 'DejaVu Sans', sans-serif; font-size: 9.5px; line-height: 13.5px; color: #3a4150; margin: 0; }
        b, strong { font-weight: bold; color: #1f2633; }
        table { border-collapse: collapse; }
        .w100 { width: 100%; }
        .top td, .info td { vertical-align: top; }
        .title { font-size: 26px; line-height: 30px; font-weight: bold; letter-spacing: 4px; color: #4b5563; text-align: right; }
        .barcode { text-align: right; margin-top: 4px; }
        .logo-box { display: inline-block; padding: 12px 20px; border-radius: 8px; font-size: 18px; font-weight: bold; }
        .org { font-size: 10.5px; font-weight: bold; color: #1f2633; margin-bottom: 2px; }
        .line { margin: 0; }
        .party { margin-bottom: 12px; }
        .hr { height: 1px; background: #e3e8ee; margin: 14px 0; }
        .thead { border-radius: 6px; }
        .thead th { font-size: 8.3px; line-height: 11px; font-weight: bold; padding: 9px 5px; }
        .prod td { font-size: 9px; padding: 11px 5px 10px; vertical-align: top; color: #3a4150; }
        .l { text-align: left; } .c { text-align: center; } .r { text-align: right; }
        .pname { font-weight: bold; color: #1f2633; font-size: 9.5px; }
        .psub { font-size: 7.8px; color: #8a94a3; }
        .bank td { vertical-align: top; }
        .tot td { padding: 3px 0; font-size: 9.5px; }
        .tot .k { font-weight: bold; color: #1f2633; }
        .tot .v { text-align: right; }
        .grand td { padding-top: 7px; }
        .words { border-radius: 5px; padding: 7px 12px; font-size: 9.5px; font-weight: bold; margin-top: 16px; }
    </style>
</head>
<body>

{{-- Logo | QUOTATION + barcode --}}
<table class="w100 top">
    <tr>
        <td style="width:55%;">
            @if (!empty($c->logo_data))
                <img src="{{ $c->logo_data }}" alt="logo" style="max-width:170px; max-height:84px;">
            @else
                <div class="logo-box" style="{{ $bar() }} color:{{ $theme['on'] }};">{{ strtoupper(mb_substr($c->name ?? 'Q', 0, 2)) }}</div>
            @endif
        </td>
        <td style="width:45%;">
            <div class="title">{{ $pdf_title }}</div>
            @if ($barcode)
                <div class="barcode"><img src="{{ $barcode }}" alt="{{ $quoteCode }}" style="height:30px;"></div>
            @endif
        </td>
    </tr>
</table>

{{-- Company | Buyer + Consignee --}}
<table class="w100 info" style="margin-top:26px;">
    <tr>
        <td style="width:58%; padding-right:24px;">
            <div class="org">{{ $c->name }},</div>
            @if (!empty($c->address))<div class="line">{{ $c->address }}</div>@endif
            @if (!empty($c->mobile))<div class="line">{{ $c->mobile }}</div>@endif
            @if (!empty($c->email))<div class="line">{{ $c->email }}</div>@endif
            @foreach ($kv as $k => $v)
                @if ($v !== '')<div class="line"><b>{{ $k }} :</b> {{ $v }}</div>@endif
            @endforeach
            @if ($oneStar)
                <div class="line" style="margin-top:1px;"><b>One Star Export House Details:-</b></div>
                @foreach ($oneStar as $k => $v)<div class="line"><b>{{ $k }} :</b> {{ $v }}</div>@endforeach
            @endif
        </td>
        <td style="width:42%;">
            <div class="party">
                <div class="line"><b>Buyer Name :</b> {{ $buyer->name }}</div>
                @if ($buyer->line)<div class="line">{{ $buyer->line }}</div>@endif
                @if ($buyer->email)<div class="line">{{ $buyer->email }}</div>@endif
                @if ($buyer->phone)<div class="line">{{ $buyer->phone }}</div>@endif
                @if ($buyer->gst_no)<div class="line"><b>GST No :</b> {{ $buyer->gst_no }}</div>@endif
            </div>
            @if ($consignee)
                <div class="party">
                    <div class="line"><b>Consignee Name :</b> {{ $consignee->name }}</div>
                    @if ($consignee->line)<div class="line">{{ $consignee->line }}</div>@endif
                    @if ($consignee->email)<div class="line">{{ $consignee->email }}</div>@endif
                    @if ($consignee->phone)<div class="line">{{ $consignee->phone }}</div>@endif
                </div>
            @endif
        </td>
    </tr>
</table>

<div class="hr"></div>

{{-- Product table: gradient header bar, then the rows with the same column widths --}}
<div class="thead" style="{{ $bar() }}">
    <table class="w100" style="table-layout:fixed;">
        <tr>
            @foreach ($cols as [$label, $w, $al])
                <th class="{{ $al }}" style="width:{{ $w }}%; color:{{ $theme['on'] }};{{ $loop->first ? ' padding-left:10px;' : '' }}">{!! $label !!}</th>
            @endforeach
        </tr>
    </table>
</div>
<table class="w100 prod" style="table-layout:fixed;">
    @foreach ($rows as $i => $row)
        <tr>
            <td class="l" style="width:6%; padding-left:10px;">{{ $i + 1 }}</td>
            <td class="l" style="width:21%;">
                <div class="pname">{{ $row['name'] }}</div>
                @if ($row['sub'])<div class="psub">{{ $row['sub'] }}</div>@endif
            </td>
            <td class="c" style="width:9%;">{{ $row['segment'] }}</td>
            <td class="c" style="width:8%;">{{ $qty($row['quantity']) }}</td>
            <td class="c" style="width:6%;">{{ $row['uom'] }}</td>
            <td class="c" style="width:11%;">{{ $num($row['rate']) }}</td>
            <td class="c" style="width:6%;">{{ rtrim(rtrim(number_format((float) $row['tax_pct'], 2), '0'), '.') }}%</td>
            <td class="c" style="width:10%;">{{ $num($row['tax_amount']) }}</td>
            <td class="c" style="width:10%;">{{ $num($row['rate_with_tax']) }}</td>
            <td class="c" style="width:13%;"><b>{{ $num($row['amount']) }}</b></td>
        </tr>
    @endforeach
</table>

<div class="hr" style="margin-top:4px;"></div>

{{-- Bank details | Totals --}}
<table class="w100 bank">
    <tr>
        <td style="width:58%; padding-right:24px;">
            @if ($bank)
                @if ($bank->bank_name)<div class="line"><b>Bank Name :</b> {{ $bank->bank_name }}</div>@endif
                @if ($bank->account_holder)<div class="line"><b>Account Holder Name :</b> {{ $bank->account_holder }}</div>@endif
                @if ($bank->city)<div class="line"><b>Address :</b> {{ $bank->city }}</div>@endif
                @if ($bank->branch_name || $bank->ad_code)
                    <div class="line">
                        @if ($bank->branch_name)<b>Branch :</b> {{ $bank->branch_name }}@endif
                        @if ($bank->ad_code) &nbsp;<b>Ad Code :</b> {{ $bank->ad_code }}@endif
                    </div>
                @endif
                <div class="line">
                    @if ($bank->account_number)<b>Account No :</b> {{ $bank->account_number }}@endif
                    @if ($bank->ifsc_code) &nbsp;<b>IFSC :</b> {{ $bank->ifsc_code }}@endif
                    @if ($bank->swift_code) &nbsp;<b>Swift Code :</b> {{ $bank->swift_code }}@endif
                </div>
            @endif
        </td>
        <td style="width:42%;">
            <table class="w100 tot">
                <tr><td class="k">Sub Total (Without Tax)</td><td class="v">{{ $num($subTotal) }}</td></tr>
                <tr><td class="k">Tax Amount ({{ rtrim(rtrim(number_format((float) $taxPct, 2), '0'), '.') }}%)</td><td class="v">{{ $num($taxAmount) }}</td></tr>
                <tr><td class="k">Shipping Cost</td><td class="v">{{ $num($shippingCost) }}</td></tr>
                <tr><td class="k">Packaging Cost</td><td class="v">{{ $num($packagingCost) }}</td></tr>
                <tr class="grand">
                    <td class="k" style="font-size:10.5px;">Grand Total:</td>
                    <td class="v" style="font-size:12px; font-weight:bold; color:{{ $theme['accent'] }};">{{ $currency }} {{ $num($grandTotal) }}</td>
                </tr>
            </table>
        </td>
    </tr>
</table>

<div class="words" style="{{ $bar() }} color:{{ $theme['on'] }};">Amount In Words : {{ $amountInWords }}</div>

</body>
</html>
