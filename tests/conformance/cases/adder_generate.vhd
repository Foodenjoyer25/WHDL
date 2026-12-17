-- @top tb
-- @why for-generate ripple-carry adder checked against numeric_std over every input pair
library ieee; use ieee.std_logic_1164.all;
entity full_adder is port (a, b, ci : in std_logic; s, co : out std_logic); end;
architecture rtl of full_adder is
begin
  s <= a xor b xor ci;
  co <= (a and b) or (ci and (a xor b));
end;

library ieee; use ieee.std_logic_1164.all;
entity ripple is
  generic (N : positive := 4);
  port (a, b : in std_logic_vector(N - 1 downto 0); ci : in std_logic;
        s : out std_logic_vector(N - 1 downto 0); co : out std_logic);
end;
architecture structural of ripple is
  signal c : std_logic_vector(N downto 0);
begin
  c(0) <= ci;
  g : for i in 0 to N - 1 generate
    fa : entity work.full_adder port map (a(i), b(i), c(i), s(i), c(i + 1));
  end generate;
  co <= c(N);
end;

library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  constant N : positive := 4;
  signal a, b, s : std_logic_vector(N - 1 downto 0);
  signal ci, co : std_logic;
begin
  dut : entity work.ripple generic map (N) port map (a, b, ci, s, co);
  process
    variable expected : unsigned(N downto 0);
    variable errors : natural := 0;
  begin
    for c in 0 to 1 loop
      for i in 0 to 2 ** N - 1 loop
        for j in 0 to 2 ** N - 1 loop
          a <= std_logic_vector(to_unsigned(i, N)); b <= std_logic_vector(to_unsigned(j, N));
          ci <= '1' when c = 1 else '0';
          wait for 1 ns;
          expected := to_unsigned(i + j + c, N + 1);
          if co & s /= std_logic_vector(expected) then errors := errors + 1; end if;
        end loop;
      end loop;
    end loop;
    report "checked " & integer'image(2 * 4 ** N) & " sums, " & integer'image(errors) & " errors";
    wait;
  end process;
end;
