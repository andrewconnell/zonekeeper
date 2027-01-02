---
title: Frequently asked questions
navLabel: FAQ
---

## Does Zonekeeper delete DNS records that are not in the zone file?

No. A live record that the file never mentions is reported as undeclared, and is never changed or deleted. Removing a line from the file deletes nothing either. Zonekeeper deletes a record only when its declaration says `state: absent`, so a reviewer reads every deletion in the pull request.

## Can adding Zonekeeper to a live Cloudflare zone break my email?

Setting it up can't change the zone. `init` writes the zone file with every record protected, and Zonekeeper never writes a protected record. You then hand records over with `promote`, a few at a time, and your mail records can stay protected for good.

## What happens when someone changes a record in the Cloudflare dashboard?

A daily run compares each zone with its file, and keeps one issue open for each zone that differs. If the change makes a plan differ from the one you reviewed, the apply stops before it writes anything.

## Which Cloudflare API tokens does Zonekeeper need?

Two custom tokens limited to your zone: one with **DNS Read** for plans and drift checks, and one with **DNS Edit** for the apply. The edit token is stored in a GitHub environment that only `main` can use.

## How is Zonekeeper different from DNSControl, OctoDNS and Terraform?

Zonekeeper works with Cloudflare only, and leaves every record alone until you hand it over. By default, DNSControl and OctoDNS delete live records that are missing from their config. Terraform leaves those alone, but needs a state file, and Zonekeeper has none. The [comparison]({{repo}}/blob/main/docs/comparison.md) also says when another tool is the better pick.
