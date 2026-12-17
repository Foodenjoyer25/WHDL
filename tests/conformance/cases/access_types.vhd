-- @top tb
-- @why access types: a linked list built with new, walked, reversed and freed with deallocate; a line (access string)
entity tb is end;
architecture sim of tb is
begin
  process
    type node_t;
    type node_ptr is access node_t;
    type node_t is record value : integer; next_node : node_ptr; end record;
    variable head, p, prev, nxt : node_ptr := null;
    variable sum, count : integer := 0;
    type str_ptr is access string;
    variable s : str_ptr;
  begin
    for i in 1 to 10 loop head := new node_t'(i * i, head); end loop;
    p := head;
    while p /= null loop sum := sum + p.value; count := count + 1; p := p.next_node; end loop;
    report integer'image(count) & " nodes, sum " & integer'image(sum) & ", head " & integer'image(head.value);
    prev := null; p := head;
    while p /= null loop nxt := p.next_node; p.next_node := prev; prev := p; p := nxt; end loop;
    head := prev;
    report "reversed head " & integer'image(head.value) & ", second " & integer'image(head.next_node.value);
    while head /= null loop p := head.next_node; deallocate(head); head := p; end loop;
    s := new string'("dynamic");
    report s.all & " length " & integer'image(s'length);
    deallocate(s);
    report "freed: " & boolean'image(s = null);
    wait;
  end process;
end;
