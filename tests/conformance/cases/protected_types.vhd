-- @top tb
-- @why a protected type as a shared variable, updated by several processes (a scoreboard)
entity tb is end;
architecture sim of tb is
  type scoreboard_t is protected
    procedure pass;
    procedure fail(msg : string);
    impure function passes return natural;
    impure function fails return natural;
  end protected;
  type scoreboard_t is protected body
    variable n_pass, n_fail : natural := 0;
    procedure pass is begin n_pass := n_pass + 1; end;
    procedure fail(msg : string) is begin n_fail := n_fail + 1; report "check failed: " & msg severity warning; end;
    impure function passes return natural is begin return n_pass; end;
    impure function fails return natural is begin return n_fail; end;
  end protected body;
  shared variable sb : scoreboard_t;
  signal done : bit_vector(1 to 2);
begin
  p1 : process begin
    for i in 1 to 5 loop wait for 3 ns; if i mod 4 = 0 then sb.fail("p1 step " & integer'image(i)); else sb.pass; end if; end loop;
    done(1) <= '1'; wait;
  end process;
  p2 : process begin
    for i in 1 to 4 loop wait for 4 ns; sb.pass; end loop;
    done(2) <= '1'; wait;
  end process;
  process begin
    wait until done = "11";
    report "passes " & integer'image(sb.passes) & ", fails " & integer'image(sb.fails);
    wait;
  end process;
end;
